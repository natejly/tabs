import assert from 'node:assert/strict'
import http from 'node:http'
import type net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import sshenv, { hooks, joinCommand } from './index.js'
import { discoverHosts, parseKnownHosts, parseSshConfig, validHost } from './hosts.js'
import { updateRemote, probe, type UpdateStage } from './runtime.js'
import { Prompts, sshError, targetArg, type Runner } from './ssh.js'
import { startRelay, tunnelArgs } from './tunnel.js'

test('ssh config: concrete aliases with user, port and HostName; patterns and Match blocks are skipped; Include is followed', () => {
  const cfg = `Host box\n  HostName 10.0.0.5\n  User ana\n  Port 2222\nHost *.corp web-?\nHost a b # comment\n  User shared\nMatch host x\n  User no\nInclude extra`
  const hosts = parseSshConfig(cfg, (p) => (p === 'extra' ? ['Host inc\n  HostName inc.example.com'] : []))
  assert.deepEqual(hosts.map((h) => h.alias), ['box', 'a', 'b', 'inc'])
  assert.deepEqual(hosts[0], { alias: 'box', hostName: '10.0.0.5', user: 'ana', port: 2222, source: 'config' })
  assert.equal(hosts[1]!.user, 'shared')
  assert.equal(hosts[3]!.hostName, 'inc.example.com')
})

test('known_hosts: plain and bracketed names; hashed, marker and wildcard lines are not hosts', () => {
  const hosts = parseKnownHosts('# c\nhost1,[host2]:2200 ssh-ed25519 AAAA\n|1|abc|def ssh-rsa AAAA\n@cert-authority *.x ssh-rsa AAAA\n*.wild ssh-rsa AAAA\n')
  assert.deepEqual(hosts.map((h) => [h.alias, h.port]), [['host1', undefined], ['host2', 2200]])
})

test('discoverHosts reads ~/.ssh/config and known_hosts, config first, no duplicates', () => {
  const home = mkdtempSync(join(tmpdir(), 'sshhome-'))
  mkdirSync(join(home, '.ssh/conf.d'), { recursive: true })
  writeFileSync(join(home, '.ssh/config'), 'Include conf.d/*\nHost zed\n  User z\n')
  writeFileSync(join(home, '.ssh/conf.d/a'), 'Host alpha\n')
  writeFileSync(join(home, '.ssh/known_hosts'), 'zed ssh-ed25519 AAAA\nbeta ssh-ed25519 AAAA\n')
  const h = discoverHosts(home)
  assert.deepEqual(h.map((x) => `${x.alias}:${x.source}`), ['alpha:config', 'beta:known_hosts', 'zed:config'])
})

test('a host that could be an option is refused before ssh sees it', () => {
  assert.equal(validHost('-oProxyCommand=x'), false)
  assert.equal(validHost('host name'), false)
  assert.equal(validHost('me@host-1.example.com'), true)
  assert.throws(() => targetArg({ host: '-oProxyCommand=x' }), /not a valid/)
  assert.deepEqual(targetArg({ host: 'h', user: 'u', port: 22 }), ['-p', '22', '-l', 'u', '--', 'h'])
})

test('prompts: an answer reaches ssh once, a confirm answer is only yes or no, cancel and timeout give null', async () => {
  const p = new Prompts(Date.now, 40)
  const a = p.ask('e1', 'box', 'ana@box\'s password: ', false)
  const [pw] = p.list()
  assert.equal(pw!.kind, 'password')
  assert.equal(JSON.stringify(p.list()).includes('done'), false)
  assert.ok(p.answer(pw!.id, 'hunter2'))
  assert.equal(await a, 'hunter2')
  assert.equal(p.answer(pw!.id, 'again'), false)
  const c = p.ask('e1', 'box', 'Are you sure you want to continue connecting (yes/no)? ', false)
  p.answer(p.list()[0]!.id, 'maybe')
  assert.equal(await c, 'no')
  assert.equal(await p.ask('e2', 'box', 'password: ', false), null) // 40 ms timeout
  const d = p.ask('e3', 'box', 'password: ', false)
  p.cancelFor('e3')
  assert.equal(await d, null)
})

test('relay adds a forwarding header, so the server never takes a tunnelled request for the Mac itself', async () => {
  const up = http.createServer((req, res) => res.end(JSON.stringify({ xff: req.headers['x-forwarded-for'] })))
  await new Promise<void>((r) => up.listen(0, '127.0.0.1', r))
  const relay = await startRelay((up.address() as { port: number }).port)
  const body = await fetch(`http://127.0.0.1:${relay.port}/`, { headers: { 'x-forwarded-for': '1.2.3.4' } }).then((r) => r.json()) as { xff: string }
  assert.equal(body.xff, '10.255.255.254') // a client cannot pick its own address either
  relay.close(); up.close()
})

test('tunnel args: reverse and forward, loopback on both ends, exit if the forward fails', () => {
  const r = tunnelArgs({ controlDir: '/tmp/c', target: { host: 'h' }, forward: { kind: 'R', remotePort: 47001, localPort: 5000 } })
  assert.deepEqual(r.slice(-4), ['-R', '127.0.0.1:47001:127.0.0.1:5000', '--', 'h'])
  assert.ok(r.includes('ExitOnForwardFailure=yes') && r.includes('ControlPath=none'))
  const l = tunnelArgs({ controlDir: '/tmp/c', target: { host: 'h', user: 'u' }, forward: { kind: 'L', remotePort: 3000, localPort: 5001 } })
  assert.ok(l.join(' ').includes('-L 127.0.0.1:5001:127.0.0.1:3000'))
})

const fake = (script: (cmd: string) => { code?: number; stdout?: string; stderr?: string }): { run: Runner; cmds: string[] } => {
  const cmds: string[] = []
  return { cmds, run: async (argv) => { const cmd = argv[argv.length - 1]!; cmds.push(cmd); const r = script(cmd); return { code: r.code ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' } } }
}

test('probe: Linux or macOS with Node 22; each problem says what to fix', async () => {
  const ok = fake(() => ({ stdout: 'Linux x86_64\n22.4.0\n' }))
  assert.deepEqual(await probe(ok.run, '/tmp/c', { host: 'h' }), { os: 'Linux', arch: 'x86_64', node: '22.4.0' })
  await assert.rejects(probe(fake(() => ({ stdout: 'Linux x86_64\n20.1.0\n' })).run, '/tmp/c', { host: 'h' }), /needs Node 22/)
  await assert.rejects(probe(fake(() => ({ stdout: 'Linux x86_64\nNONODE\n' })).run, '/tmp/c', { host: 'h' }), /Node is not installed/)
  await assert.rejects(probe(fake(() => ({ stdout: 'FreeBSD amd64\n' })).run, '/tmp/c', { host: 'h' }), /not supported/)
  await assert.rejects(probe(fake(() => ({ code: 255, stderr: 'ssh: Could not resolve hostname h\n' })).run, '/tmp/c', { host: 'h' }), /Could not resolve/)
})

const deps = (f: ReturnType<typeof fake>, online: boolean, stages: UpdateStage[]) => ({
  run: f.run, dir: '/tmp/c', target: { host: 'h' }, build: async () => ({ dir: '/x', version: 'new' }), tar: async () => Buffer.from('t'), online: async () => online, stage: (s: UpdateStage) => void stages.push(s),
})

test('update: installs the new runtime, restarts, and finishes when the host comes back', async () => {
  const f = fake((c) => (c.includes('VERSION') ? { stdout: 'old\n' } : {}))
  const stages: UpdateStage[] = []
  const r = await updateRemote(deps(f, true, stages))
  assert.deepEqual(r, { version: 'new', rolledBack: false })
  assert.deepEqual(stages, ['downloading', 'installing', 'resuming', 'verifying', 'done'])
  assert.ok(f.cmds.some((c) => c.includes('mv "$d/new" "$d/current"')))
})

test('update: a host that does not come back gets the previous runtime put back', async () => {
  const f = fake((c) => (c.includes('VERSION') ? { stdout: 'old\n' } : {}))
  const stages: UpdateStage[] = []
  const r = await updateRemote(deps(f, false, stages))
  assert.equal(r.rolledBack, true)
  assert.equal(r.version, 'old')
  assert.deepEqual(stages.slice(-2), ['verifying', 'rolled-back'])
  assert.ok(f.cmds.at(-1)!.includes('mv "$d/prev" "$d/current"'))
})

test('update: already on the newest version changes nothing', async () => {
  const f = fake((c) => (c.includes('VERSION') ? { stdout: 'new\n' } : {}))
  const stages: UpdateStage[] = []
  assert.deepEqual(await updateRemote(deps(f, true, stages)), { version: 'new', rolledBack: false })
  assert.deepEqual(stages, ['downloading', 'done'])
  assert.equal(f.cmds.length, 1)
})

test('keepTunnel: up only after ssh says it is connected, restarts after an exit, and stops asking when the host wants a password', async () => {
  const { EventEmitter } = await import('node:events')
  const { keepTunnel } = await import('./tunnel.js')
  const kids: Array<{ out: InstanceType<typeof EventEmitter>; err: InstanceType<typeof EventEmitter>; ev: InstanceType<typeof EventEmitter> }> = []
  const states: string[] = []
  const t = keepTunnel({
    controlDir: '/tmp/c', target: { host: 'h' }, forward: { kind: 'R', remotePort: 47000, localPort: 5000 }, backoff: { min: 10, max: 20 }, onState: (s) => states.push(s),
    spawnSsh: () => { const ev = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: undefined }); kids.push({ out: ev.stdout, err: ev.stderr, ev }); return ev as never },
  })
  await new Promise((r) => setTimeout(r, 900))
  assert.deepEqual(states, ['connecting']) // alive but no "connected" line yet: not up
  kids[0]!.out.emit('data', 'bh-tunnel-up\n')
  await new Promise((r) => setTimeout(r, 900))
  assert.deepEqual(states, ['connecting', 'up'])
  kids[0]!.ev.emit('close', 255) // the connection dropped
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(kids.length, 2)
  assert.deepEqual(states.slice(2, 4), ['down', 'connecting'])
  kids[1]!.err.emit('data', 'h: Permission denied (publickey,password).\n')
  kids[1]!.ev.emit('close', 255)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(states.at(-1), 'needs-auth')
  assert.equal(kids.length, 2) // not retried in a loop
  t.stop()
})

test('sec-5-05: the join command carries no code; the code reaches the daemon through stdin and its environment, on both attempts', () => {
  const home = mkdtempSync(join(tmpdir(), 'sshjoin-'))
  const bin = join(home, '.boathouse/runtime/current')
  mkdirSync(bin, { recursive: true })
  const log = join(home, 'calls.txt')
  writeFileSync(join(bin, 'boathouse-daemon'), `#!/bin/sh\nprintf '%s|%s\\n' "$BH_JOIN_CODE" "$*" >> "${log}"\ncase "$*" in *--service) exit 1;; esac\n`, { mode: 0o755 })
  const cmd = joinCommand(47123, "box 'one'")
  assert.ok(!/\d{6}/.test(cmd), cmd)
  const r = spawnSync('sh', ['-c', cmd], { input: '48151623\n', env: { ...process.env, HOME: home }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const calls = readFileSync(log, 'utf8').trim().split('\n')
  assert.equal(calls.length, 2) // --service failed, so --start ran
  for (const c of calls) { assert.ok(c.startsWith('48151623|join http://127.0.0.1:47123 --label '), c); assert.ok(!c.split('|')[1]!.includes('48151623')) }
})

test('a password ssh asks for: its helper asks this server, the owner answers, ssh reads exactly that; Cancel gives it nothing, and a wrong secret is refused', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [sshenv])
  ctx.settings.put({ plugins: { sshenv: { enabled: true } } }, 'owner')
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`
  ctx.cfg.port = Number(new URL(base).port)
  const own = (method: string, p: string, body?: unknown) => fetch(base + p, { method, headers: { authorization: `Bearer ${ensureToken(root)}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const asked: { code: number | null; out: string; err: string }[] = []
  let script = '', env: Record<string, string> = {}
  const ask = (prompt: string, more: Record<string, string> = {}) => new Promise<void>((done) => { // as ssh calls it: the question is the one argument
    const p = spawn(script, [prompt], { env: { PATH: process.env.PATH!, http_proxy: 'http://127.0.0.1:9', ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d })
    p.on('close', (code) => { asked.push({ code, out, err }); done() })
  })
  const prompt = async () => { for (;;) { const [p] = ((await (await own('GET', '/api/ssh/state')).json()) as { prompts: { id: string; text: string; kind: string }[] }).prompts; if (p) return p; await new Promise((r) => setTimeout(r, 20)) } }
  let over!: () => void
  const ended = new Promise<void>((r) => { over = r })
  hooks.runner = () => async (_argv, o) => { ({ script, env } = o!.askpass!); await ended; return { code: 255, stdout: '', stderr: 'Permission denied' } }
  hooks.build = async () => ({ dir: root, version: '1' }) as never
  try {
    assert.equal((await own('POST', '/api/ssh/envs', { host: 'box.example' })).status, 200)
    await waitFor(() => !!script)
    assert.doesNotMatch(readFileSync(script, 'utf8'), new RegExp(env.BH_ASKPASS_SECRET!)) // not in a file either
    assert.ok(!readFileSync(script, 'utf8').includes(process.execPath)) // the packaged app's own program runs no script
    const secret = ` p&ss=w%rd+"it's" $HOME \\n ünï `, q = `ana@box's "password" & co=100%: `
    for (const [text, more, kind, value, want] of [
      [q, {}, 'password', secret, `${secret}\n`], ['@/etc/hostname', {}, 'password', 'x', 'x\n'],
      ['Are you sure you want to continue connecting (yes/no/[fingerprint])? ', {}, 'confirm', 'yes', 'yes\n'], ['Allow use of key?', { SSH_ASKPASS_PROMPT: 'confirm' }, 'confirm', 'yes', 'yes\n'],
      [q, {}, 'password', null, ''],
    ] as const) {
      const done = ask(text, more), p = await prompt()
      assert.deepEqual([p.text, p.kind], [text, kind])
      assert.equal((await own('POST', `/api/ssh/prompts/${p.id}`, { value })).status, 200)
      await done
      assert.deepEqual(asked.pop(), { code: value === null ? 22 : 0, out: want, err: '' })
    }
    await ask(q, { BH_ASKPASS_SECRET: 'guess' })
    assert.deepEqual(asked.pop(), { code: 22, out: '', err: '' })
    await ask(q, { PATH: join(root, 'nothing') })
    assert.match(sshError({ code: 255, stdout: '', stderr: `${asked.pop()!.err}ana@box: Permission denied (password).\n` }), /needs curl/) // ssh's own line comes last
    const p = spawn(script, [q], { env: { PATH: process.env.PATH!, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }), closed = new Promise((r) => p.on('close', r))
    await prompt()
    p.kill() // ssh no longer needs the answer (a security key was touched): nothing may stay and hold its output open
    await closed
  } finally { over(); hooks.runner = hooks.build = undefined; await new Promise((r) => setTimeout(r, 50)); server.close(); cleanup() }
})
