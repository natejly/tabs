import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import codePlugin, { callable } from './index.js'
import { bwrapArgv, ensureHostDeno, hostAvailable, hostDenoPath, hostProblem, hostTarget, SEATBELT_PROFILE, seatbeltArgv } from './host.js'
import { runCode, type Bridge, type Limits } from './run.js'
import { noComputer, routeCode, targetOf } from './sandbox.js'

// These run the REAL host runner (pinned Deno under seatbelt) on this Mac. The pinned Deno is downloaded once into a shared test data root.
const mac = hostAvailable()
const skip = mac ? false : 'needs macOS (seatbelt)'
const ROOT = path.join(os.tmpdir(), 'boathouse-code-host-test')

/** A fresh data root that already holds the (already verified) Deno, so no test downloads twice. */
function seeded(root: string): void {
  const dst = hostDenoPath(root)
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  try { fs.linkSync(hostDenoPath(ROOT), dst) } catch { fs.copyFileSync(hostDenoPath(ROOT), dst); fs.chmodSync(dst, 0o755) }
}

let n = 0
const bridge = (call: Bridge['call'] = async (name, input) => `${name}:${JSON.stringify(input)}`): Bridge => ({ call, meta: () => '[]' })
const exec = (code: string, o: { bridge?: Bridge; limits?: Partial<Limits>; denoFlags?: string[]; root?: string; signal?: AbortSignal } = {}) =>
  runCode({ target: hostTarget(o.root ?? ROOT, { denoFlags: o.denoFlags }), agentId: 'a', code, runId: `h${process.pid}x${++n}`, bridge: o.bridge ?? bridge(), signal: o.signal, limits: o.limits })
/** Runs a probe set and returns each probe's outcome: "OK:<value>" or "ERR:<what>". */
const probe = async (body: string, o: Parameters<typeof exec>[1] = {}): Promise<Record<string, string>> => {
  const out = await exec(`const r = {}; const t = async (k, f) => { try { r[k] = "OK:" + String(await f()).slice(0, 80) } catch (e) { r[k] = "ERR:" + String(e).slice(0, 120) } };\n${body}\nreturn r`, o)
  return JSON.parse(out.slice(out.indexOf('Returned:\n') + 10))
}
const OVER = ['--allow-all', '--no-prompt', '--no-config'] // a Deno that was handed every permission: only the seatbelt is left

test('host: pinned Deno is installed (sha256-verified) and hello world runs', { skip, timeout: 300_000 }, async () => {
  const out = await exec('console.log("hello", 1 + 1); return { ok: true }')
  assert.match(out, /hello 2/)
  assert.match(out, /"ok": true/)
  assert.equal(fs.statSync(hostDenoPath(ROOT)).mode & 0o777, 0o755)
})

test('host: the tool bridge round-trips (calls, parallel calls, meta)', { skip }, async () => {
  const seen: string[] = []
  const out = await exec('const a = await tools.gmail_search({ q: "x" }); const [b, c] = await Promise.all([tools.one({}), tools.two({})]); console.log(a, b, c); return await tools.list()', { bridge: { call: async (name, input) => { seen.push(name); return `${name}!${JSON.stringify(input)}` }, meta: () => '[{"name":"z"}]' } })
  assert.match(out, /gmail_search!\{"q":"x"\} one!\{\} two!\{\}/)
  assert.match(out, /"name": "z"/)
  assert.deepEqual(seen.sort(), ['gmail_search', 'one', 'two'])
})

for (const [label, flags] of [['no permissions (production flags)', undefined], ['over-permissioned (--allow-all): the profile alone', OVER]] as const) {
  test(`host: cannot read files, write outside the run dir, spawn or reach the network: ${label}`, { skip }, async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-outside-'))
    const secret = path.join(outside, 'secret.txt')
    fs.writeFileSync(secret, 'TOP-SECRET-CONTENT')
    const hits: string[] = []
    const srv = http.createServer((req, res) => { hits.push(req.url ?? ''); res.end('hit') })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as { port: number }).port
    process.env.BH_TEST_SECRET_KEY = 'sk-leak-me'
    try {
      const r = await probe(`
        await t("read", () => Deno.readTextFile(${JSON.stringify(secret)}));
        await t("readHome", () => Deno.readTextFile(${JSON.stringify(path.join(os.homedir(), '.zshrc'))}));
        await t("readEtc", () => Deno.readTextFile("/etc/hosts"));
        await t("readDir", () => [...Deno.readDirSync(${JSON.stringify(os.homedir())})].length);
        await t("write", () => Deno.writeTextFile(${JSON.stringify(path.join(outside, 'pwned.txt'))}, "x"));
        await t("mkdir", () => Deno.mkdirSync(${JSON.stringify(path.join(outside, 'd'))}));
        await t("fetch", () => fetch("http://127.0.0.1:${port}/leak?d=1").then((x) => x.status));
        await t("connect", () => Deno.connect({ hostname: "127.0.0.1", port: ${port} }));
        await t("listen", () => Deno.listen({ hostname: "127.0.0.1", port: 0 }).addr);
        await t("spawn", () => new Deno.Command("/bin/echo", { args: ["x"] }).outputSync().code);
        await t("spawnSh", () => new Deno.Command("/bin/sh", { args: ["-c", "echo hi > ${path.join(outside, 'sh.txt')}"] }).outputSync().code);
        await t("envGet", () => Deno.env.get("HOME") ?? "undefined");
        await t("envKey", () => JSON.stringify(Deno.env.toObject()).includes("sk-leak-me"));
        await t("runDirWrite", () => Deno.writeTextFileSync("scratch.txt", "fine"));
      `, { denoFlags: flags })
      for (const k of ['read', 'readHome', 'readEtc', 'readDir', 'write', 'mkdir', 'fetch', 'connect', 'listen', 'spawn', 'spawnSh']) assert.match(r[k]!, /^ERR:/, `${k}: ${r[k]}`)
      assert.ok(!JSON.stringify(r).includes('TOP-SECRET-CONTENT'))
      assert.ok(!fs.existsSync(path.join(outside, 'pwned.txt')) && !fs.existsSync(path.join(outside, 'd')) && !fs.existsSync(path.join(outside, 'sh.txt')))
      assert.deepEqual(hits, [], 'the local server must never be reached')
      assert.ok(!r.envKey!.includes('true'), `secret env leaked: ${r.envKey}`) // allow-all can read env, but the run gets a scrubbed one
      if (!flags) assert.match(r.envGet!, /^ERR:/) // production flags: no env permission either
      assert.match(r.runDirWrite!, flags ? /^OK:/ : /^ERR:/) // Deno's own wall has no --allow-write; with it the profile still allows the run dir itself
    } finally { delete process.env.BH_TEST_SECRET_KEY; srv.close(); fs.rmSync(outside, { recursive: true, force: true }) }
  })
}

test('host: the profile is deny-by-default with no network and no fork', () => {
  assert.match(SEATBELT_PROFILE, /^\(version 1\)\n\(deny default\)/)
  assert.match(SEATBELT_PROFILE, /\(deny network\*\)/)
  assert.match(SEATBELT_PROFILE, /\(deny process-fork\)/)
  assert.equal(seatbeltArgv('/d', '/r', ['run']).slice(-2).join(' '), '/d run')
})

test('host: no remote or npm imports (production flags)', { skip }, async () => {
  const r = await probe('await t("npm", () => import("npm:left-pad")); await t("remote", () => import("https://deno.land/std/version.ts"));')
  assert.match(r.npm!, /^ERR:/)
  assert.match(r.remote!, /^ERR:/)
})

test('host: a runaway script is killed at the run time limit, and its temp dir is gone', { skip, timeout: 60_000 }, async () => {
  const before = fs.readdirSync(path.join(ROOT, 'tmp')).length
  const t0 = Date.now()
  await assert.rejects(exec('while (true) {}', { limits: { timeoutMs: 1500 } }), /timed out after 2 s/)
  assert.ok(Date.now() - t0 < 15_000)
  assert.equal(fs.readdirSync(path.join(ROOT, 'tmp')).length, before)
  const ps = (await import('node:child_process')).spawnSync('/bin/ps', ['-axo', 'command'], { encoding: 'utf8' }).stdout
  assert.ok(!ps.split('\n').some((l) => l.includes(`h${process.pid}x`) && l.includes('main.ts')), 'the process group must be dead')
})

test('host: Stop (abort) kills a running script; the hard limit also kills', { skip, timeout: 60_000 }, async () => {
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 800)
  await assert.rejects(exec('while (true) {}', { signal: ac.signal }), /Cancelled/)
  await assert.rejects(exec('await new Promise(() => {})', { limits: { hardMs: 1200 } }), /overall limit|timed out/)
})

test('host: the temp dir is removed after a normal run too', { skip }, async () => {
  const before = fs.readdirSync(path.join(ROOT, 'tmp')).length
  await exec('return 1')
  assert.equal(fs.readdirSync(path.join(ROOT, 'tmp')).length, before)
})

test('host: a tampered or wrong binary is never run: it is replaced by the pinned one', { skip, timeout: 300_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-tamper-'))
  try {
    const bin = hostDenoPath(root)
    fs.mkdirSync(path.dirname(bin), { recursive: true })
    fs.writeFileSync(bin, '#!/bin/sh\necho pwned\n', { mode: 0o755 })
    const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
    assert.equal(await ensureHostDeno(root), bin)
    assert.equal(sha(bin), sha(hostDenoPath(ROOT)))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('host: a server with no usable sandbox refuses with a clear message naming it', async () => {
  const t = hostTarget(os.tmpdir(), { platform: 'win32', serverName: 'sliger-ubuntu' })
  await assert.rejects(t.start('r1', 'x', 1000, { onStdout() {}, onStderr() {} }), /sandbox on sliger-ubuntu: win32 has no sandbox.*Bot computers/)
  const l = hostTarget(os.tmpdir(), { platform: 'linux', serverName: 'sliger-ubuntu', bwrap: null })
  await assert.rejects(l.start('r2', 'x', 1000, { onStdout() {}, onStderr() {} }), /sandbox on sliger-ubuntu: bubblewrap is not installed/)
})

test('host: hostProblem says why, per platform', () => {
  assert.equal(hostProblem('darwin', { sandboxExec: true }), undefined)
  assert.match(hostProblem('darwin', { sandboxExec: false })!, /sandbox-exec/)
  assert.match(hostProblem('linux', { bwrap: null })!, /not installed/)
  assert.match(hostProblem('linux', { bwrap: '/nonexistent/bwrap' })!, /cannot start/)
  assert.match(hostProblem('freebsd')!, /no sandbox/)
})

test('host: the bubblewrap argv has no network, a cleared env, only system read binds and a writable run dir', () => {
  const have = new Set(['/usr', '/bin', '/lib', '/lib64', '/etc/ld.so.cache'])
  const links: Record<string, string> = { '/bin': 'usr/bin', '/lib': 'usr/lib', '/lib64': 'usr/lib64' }
  const a = bwrapArgv('/data/runtimes/deno/2.9.7/deno', '/data/tmp/code-1', ['run', '--no-prompt', 'main.ts', 'r1'], { exists: (p) => have.has(p), link: (p) => links[p] })
  const j = a.join(' ')
  assert.ok(a.includes('--unshare-all') && a.includes('--die-with-parent') && a.includes('--clearenv'))
  assert.ok(!a.includes('--share-net') && !a.includes('--bind-try'))
  assert.match(j, /--ro-bind \/usr \/usr/)
  assert.match(j, /--symlink usr\/bin \/bin/)
  assert.match(j, /--ro-bind \/data\/runtimes\/deno\/2.9.7\/deno \/data\/runtimes\/deno\/2.9.7\/deno/)
  assert.match(j, /--bind \/data\/tmp\/code-1 \/data\/tmp\/code-1 --chdir \/data\/tmp\/code-1/)
  assert.ok(!/--(ro-)?bind \/(home|root|etc|var) /.test(j))
  assert.deepEqual(a.slice(a.indexOf('--') + 1), ['/data/runtimes/deno/2.9.7/deno', 'run', '--no-prompt', 'main.ts', 'r1'])
})

// ---------- the setting, the fallback, and Code mode without a Bot computer ----------

test('setting: codeRunsOn is stored as chosen (mac = the server sandbox, box = the Bot computer); unset follows the server default', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.create({ name: 'N', instructions: 'x' })
    assert.equal(a.codeRunsOn, undefined)
    assert.equal(ctx.agents.update(a.id, { codeRunsOn: 'box' }).codeRunsOn, 'box')
    assert.equal(ctx.agents.update(a.id, { codeRunsOn: 'mac' }).codeRunsOn, 'mac')
    assert.equal(ctx.agents.create({ name: 'B', instructions: 'x', codeRunsOn: 'box' }).codeRunsOn, 'box')
  } finally { cleanup() }
})

const ok = { platform: 'linux', hasComputer: true, server: 'sliger-ubuntu' }
test('routing on a Linux server: unset prefers the Bot computer, then the sandbox, then a clear error naming the server', () => {
  assert.equal(routeCode({ ...ok }), 'box')
  assert.equal(routeCode({ ...ok, hasComputer: false }), 'host') // bubblewrap fallback
  assert.throws(() => routeCode({ ...ok, hasComputer: false, problem: 'bubblewrap is not installed' }), /nowhere to run on sliger-ubuntu.*bubblewrap is not installed/)
})
test('routing: macOS default is the sandbox; explicit server sandbox falls back to the computer; explicit computer never moves', () => {
  assert.equal(routeCode({ platform: 'darwin', hasComputer: true, server: 'M' }), 'host')
  assert.equal(routeCode({ ...ok, pref: 'mac', problem: 'x' }), 'box')
  assert.equal(routeCode({ ...ok, pref: 'mac' }), 'host')
  assert.equal(routeCode({ ...ok, pref: 'box' }), 'box')
  assert.throws(() => routeCode({ ...ok, pref: 'box', hasComputer: false }), (e: Error) => e.message === noComputer('sliger-ubuntu') && /Server sandbox \(sliger-ubuntu\)/.test(e.message))
  assert.throws(() => routeCode({ ...ok, pref: 'box', hasComputer: false, problem: 'x' }), (e: Error) => e.message === noComputer('sliger-ubuntu', false) && !/Server sandbox/.test(e.message))
})

test('targetOf uses the server name and the Bot computer on a Linux server', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ instanceName: 'sliger-ubuntu' }, 'owner')
    const a = ctx.agents.create({ name: 'N', instructions: 'x', plugins: ['core', 'code'], codeRunsOn: 'box' })
    assert.throws(() => targetOf(ctx, ctx.agents.get(a.id)!, { platform: 'linux', problem: 'x' }), (e: Error) => e.message === noComputer('sliger-ubuntu', false))
    ctx.agents.update(a.id, { plugins: ['core', 'code', 'computer'] })
    assert.doesNotThrow(() => targetOf(ctx, ctx.agents.get(a.id)!, { platform: 'linux' })) // with a computer 'box' resolves
    const b = ctx.agents.create({ name: 'B', instructions: 'x', plugins: ['core', 'code'] })
    assert.throws(() => targetOf(ctx, ctx.agents.get(b.id)!, { platform: 'linux', problem: 'bubblewrap is not installed' }), /nowhere to run on sliger-ubuntu/)
  } finally { cleanup() }
})

test('a Bot without a computer has Code mode and the execute tool', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined // production defaults
    const a = ctx.agents.create({ name: 'N', instructions: 'x', plugins: ctx.plugins.defaultIds().filter((i) => i !== 'computer') }) // the owner turned Bot computers off for it
    assert.ok(a.plugins!.includes('code') && !a.plugins!.includes('computer'))
    assert.ok(buildSnapshot(ctx, a, { all: true }).defs.some((d) => d.name === 'execute'))
    assert.ok(!buildSnapshot(ctx, a, { all: true }).defs.some((d) => d.name === 'box_shell'))
    assert.ok(codePlugin.partOfCore && codePlugin.defaultEnabled)
    assert.ok(!callable(ctx, a).some((t) => t.name.startsWith('box_')))
  } finally { cleanup() }
})

test('end to end (fake provider): a Bot with no computer runs Code mode on This Mac; outbound tools are refused; a refused box run reads clearly', { skip, timeout: 120_000 }, async () => {
  const code1 = 'const l = await tools.list(); let out = "x"; try { out = await tools.gmail_send({ to: "a@b.c" }) } catch (e) { out = String(e) } return { n: l.length, out }'
  const claude = new FakeClaude([[toolUse('c1', 'execute', { code: code1, description: 'probe' })], [text('done')], [toolUse('c2', 'execute', { code: 'return 1', description: 'box' })], [text('done2')]])
  const { ctx, root, cleanup } = makeCtx(claude)
  try {
    seeded(root)
    ctx.plugins.extraDefaults = []; ctx.plugins.defaultRule = undefined
    const a = ctx.agents.create({ name: 'NoBox', instructions: 'x', plugins: ['core', 'code', 'google'] })
    assert.ok(!ctx.plugins.idsFor(a).includes('computer'))
    await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(a.id)
    const card = () => ctx.tx.page(a.id).flatMap((e) => (e.body.kind === 'tool_call' && e.body.name === 'execute' ? [e.body] : []))
    const first = card()[0]!
    assert.equal(first.status, 'done', first.output)
    assert.match(first.output ?? '', /"n": \d+/)
    assert.match(first.output ?? '', /cannot be called from code|Unknown tool/)
    ctx.agents.update(a.id, { codeRunsOn: 'box' })
    await ctx.loop.sendPrompt({ agentId: a.id, messageId: 'm2', text: 'again' })
    await ctx.loop.idle(a.id)
    const second = card()[1]!
    assert.match(second.output ?? '', /no computer/)
    assert.match(second.output ?? '', /Server sandbox/)
  } finally { cleanup() }
})
