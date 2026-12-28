import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { dataRootId } from '../packages/protocol/src/dataroot.js'
import { parseJoin } from '../packages/protocol/src/joinlink.js'
import { ask, Fail, grantText, mint, parseArgs, preflight, tailscaleIp, terminalQr, type Deps, type Opts } from './pair.js'

const TOKEN = 't'.repeat(64)
const CLI = 'c'.repeat(64)
/** A data folder with the command token its server would have written there. */
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'pair-')); writeFileSync(join(d, 'cli.json'), JSON.stringify({ token: CLI })); after(() => rmSync(d, { recursive: true, force: true })); return d }
const ROOT = folder(), OTHER = folder()
const ENV = { TABS_DATA_ROOT: ROOT }

test('parseArgs: defaults are limited, no secrets, port 4000; flags and values parse; junk is refused', () => {
  assert.deepEqual(parseArgs([], ENV), { owner: false, secrets: false, bind: false, codeOnly: false, yes: false, port: 4000, dataRoot: ROOT })
  assert.deepEqual(parseArgs(['--', '--owner', '--secrets', '--bind', '--yes', '--label', ' Nate Mac ', '--port', '4100'], ENV), { codeOnly: false, owner: true, secrets: true, bind: true, yes: true, label: 'Nate Mac', port: 4100, dataRoot: ROOT })
  assert.equal((parseArgs([], { ...ENV, PORT: '4321' }) as Opts).port, 4321)
  for (const bad of [['--root'], ['--label'], ['--label', '--owner'], ['--port', 'x'], ['--port', '70000'], ['--label', ' ']]) assert.ok('error' in (parseArgs(bad, ENV) as object), bad.join(' '))
})

test('grantText: says in plain words what the code grants', () => {
  assert.match(grantText({ owner: true, secrets: false }), /^Full control of this server/)
  assert.doesNotMatch(grantText({ owner: true, secrets: false }), /secrets/)
  assert.match(grantText({ owner: true, secrets: true }), /can use saved secrets/)
  assert.match(grantText({ owner: false, secrets: false }), /^Limited access/)
})

test('tailscaleIp: missing, not up and garbage output each exit with what to do; a good address passes', () => {
  const enoent = () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }) }
  assert.throws(() => tailscaleIp(enoent), (e) => e instanceof Fail && /not installed/.test(e.message))
  assert.throws(() => tailscaleIp(() => { throw new Error('exit 1') }), (e) => e instanceof Fail && /sudo tailscale up/.test(e.message))
  assert.throws(() => tailscaleIp(() => '\n'), Fail)
  assert.throws(() => tailscaleIp(() => '192.168.1.5\n'), Fail) // not a tailnet address
  assert.equal(tailscaleIp(() => '100.101.102.103\n'), '100.101.102.103')
})

/** A fake server: records calls, answers like the real routes. */
function fake(o: { bound?: string; /** What the server says of pairing by itself. */ auto?: 'on' | 'off' | 'wait'; restart?: boolean; status?: number; health?: 'ours' | 'other' | 'tunnel' | 'old' | 'noid' | 'down'; root?: string; /** How it answers the challenge: as the real server, not at all (an id is easy to copy), or with an answer the real server gave on its own port. */ proof?: 'none' | 'junk' | 'relayed' } = {}) {
  const health: { url: string; auth?: string }[] = []
  const calls: { method: string; path: string; auth?: string; body?: any; url: string }[] = []
  let bound = o.bound
  const f = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    if (u.pathname === '/health') {
      health.push({ url, auth: (init.headers as Record<string, string> | undefined)?.authorization })
      if (o.health === 'down') throw new Error('ECONNREFUSED')
      const nonce = u.searchParams.get('proof')
      const proof = !nonce || o.proof === 'none' || o.health === 'old' ? undefined : o.proof === 'junk' ? 'f'.repeat(64) : createHmac('sha256', o.health === 'tunnel' ? 'x'.repeat(40) : CLI).update(`tabs-health:${o.proof === 'relayed' ? '4001' : u.port}:${nonce}`).digest('hex')
      return new Response(JSON.stringify({ ok: true, ...(proof ? { proof } : {}), ...(o.health === 'noid' ? {} : { dataRootId: o.health === 'other' ? dataRootId('/somewhere/else') : dataRootId(o.root ?? ROOT) }) }))
    }
    const body = init.body ? JSON.parse(init.body as string) : undefined
    calls.push({ method: init.method!, path: u.pathname, auth: (init.headers as Record<string, string>).authorization, body, url })
    const json = (v: unknown, status = o.status ?? 200) => new Response(JSON.stringify(v), { status })
    if (u.pathname === '/api/bind' && init.method === 'GET') return json({ hosts: ['127.0.0.1'], ...(bound ? { tailnetIp: bound } : {}), ...(o.auto ? { autoPair: o.auto } : {}) })
    if (u.pathname === '/api/bind') { bound = body.host; return json({ hosts: ['127.0.0.1', bound], tailnetIp: bound, ...(o.restart ? { restartRequired: true } : {}) }) }
    return json({ code: '123456', url: body.phone ? 'http://box.tail1.ts.net:4000' : body.url, expiresAt: 1_000_000 + 300_000, grant: body.grant, secrets: body.secrets })
  }) as unknown as typeof fetch
  const asked: string[][] = []
  const deps = (ts: () => string, answer = true): Deps => ({ fetch: f, tailscaleIp: ts, readToken: () => TOKEN, now: () => 1_000_000, confirm: async (lines) => (asked.push(lines), answer) })
  return { calls, deps, asked, health }
}
const opts = (x: Partial<Opts> = {}): Opts => ({ owner: false, secrets: false, bind: false, codeOnly: false, yes: false, port: 4000, dataRoot: ROOT, ...x })

test('mint: sets the bind when none is set, mints with the chosen grant, prints address, code, grant and expiry', async () => {
  const s = fake()
  const lines = await mint(opts({ owner: true, secrets: true, bind: true, label: 'Mac' }), s.deps(() => '100.64.1.2'))
  assert.deepEqual(s.calls.map((c) => `${c.method} ${c.path}`), ['GET /api/bind', 'PUT /api/bind', 'POST /api/devices/pair/start'])
  assert.deepEqual(s.calls[1]!.body, { host: '100.64.1.2', told: true })
  assert.deepEqual(s.calls[2]!.body, { url: 'http://100.64.1.2:4000', grant: 'owner', secrets: true, label: 'Mac' })
  const out = lines.join('\n')
  assert.match(out, /Address:\s+http:\/\/100\.64\.1\.2:4000/)
  assert.match(out, /Code:\s+123456/)
  assert.match(out, /Full control of this server.*can use saved secrets/)
  assert.match(out, /expires in 5 minutes/)
  assert.match(out, /tabs-daemon join http:\/\/100\.64\.1\.2:4000 123456/)
  const link = /boathouse:\/\/join\?\S+/.exec(out)?.[0]
  assert.deepEqual(parseJoin(link ?? '')?.map((n) => [n.url, n.code]), [['http://100.64.1.2:4000', '123456']])
  assert.ok(!out.includes(TOKEN)) // the token is only ever sent, never printed
})

test('--bind says that the owner\'s computers then pair by themselves, and only then tells the server that it was said', async () => {
  const puts = (s: ReturnType<typeof fake>) => s.calls.filter((c) => c.method === 'PUT').map((c) => c.body), line = /other computers on this Tailscale account pair with it by themselves/
  const s = fake()
  await mint(opts({ bind: true }), s.deps(() => '100.64.1.2'))
  assert.match(s.asked[0]!.join('\n'), line)
  assert.deepEqual(puts(s), [{ host: '100.64.1.2', told: true }])
  // Opened before by something that did not say so: now it was said.
  const w = fake({ bound: '100.64.1.9', auto: 'wait' })
  await mint(opts({ bind: true }), w.deps(() => { throw new Error('tailscale must not be called') }))
  assert.deepEqual(puts(w), [{ host: '100.64.1.9', told: true }])
  for (const auto of ['on', 'off'] as const) { const x = fake({ bound: '100.64.1.9', auto }); await mint(opts({ bind: true }), x.deps(() => '')); assert.deepEqual(puts(x), [], auto) }
  // Without --bind nothing is said, so nothing is sent.
  const n = fake({ bound: '100.64.1.9', auto: 'wait' })
  await mint(opts(), n.deps(() => ''))
  assert.doesNotMatch(n.asked[0]!.join('\n'), line)
  assert.deepEqual(puts(n), [])
  // The hosted setup script keeps what --runner prints to itself.
  const r = fake(), again = fake({ bound: '100.64.1.9', auto: 'wait' })
  await mint(opts({ runner: true, bind: true }), r.deps(() => '100.64.1.2')); await mint(opts({ runner: true, bind: true }), again.deps(() => ''))
  assert.doesNotMatch(r.asked[0]!.join('\n'), line)
  assert.deepEqual([puts(r), puts(again)], [[{ host: '100.64.1.2' }], []])
  // Said no: nothing is sent at all.
  const no = fake()
  await assert.rejects(mint(opts({ bind: true }), no.deps(() => '100.64.1.2', false)), /Cancelled/)
  assert.deepEqual(no.calls, [])
})

test('mint: talks only to loopback, sends the owner token, defaults to a limited code, skips tailscale when a bind is already set', async () => {
  const s = fake({ bound: '100.100.0.7' })
  const lines = await mint(opts({ port: 4100 }), s.deps(() => { throw new Error('tailscale must not be called') }))
  assert.deepEqual(s.calls.map((c) => c.method + c.path), ['GET/api/bind', 'POST/api/devices/pair/start'])
  for (const c of s.calls) { assert.ok(c.url.startsWith('http://127.0.0.1:4100/')); assert.equal(c.auth, `Bearer ${TOKEN}`) }
  assert.deepEqual(s.calls[1]!.body, { url: 'http://100.100.0.7:4100', grant: 'device', secrets: false })
  assert.match(lines.join('\n'), /Limited access/)
})

test('mint: tailscale missing or down exits non-zero with what to do, and mints nothing', async () => {
  const s = fake()
  const down = () => { throw new Fail('Tailscale is installed but not connected. Run "sudo tailscale up", then run pnpm pair again.') }
  await assert.rejects(mint(opts({ bind: true }), s.deps(down)), /sudo tailscale up/)
  assert.deepEqual(s.calls.map((c) => c.path), ['/api/bind']) // only the read; no PUT, no pair/start
  const e = await mint(opts({ bind: true }), fake().deps(() => tailscaleIp(() => { throw Object.assign(new Error('x'), { code: 'ENOENT' }) }))).catch((x) => x)
  assert.ok(e instanceof Fail && /not installed/.test(e.message))
})

test('mint: a saved but not yet live bind, a refused token and an unreachable server are named, not mistaken for success', async () => {
  const r = fake({ restart: true })
  await assert.rejects(mint(opts({ bind: true }), r.deps(() => '100.64.1.2')), /Restart the server/)
  assert.ok(!r.calls.some((c) => c.path === '/api/devices/pair/start'))
  await assert.rejects(mint(opts({ bind: true }), fake({ status: 401 }).deps(() => '100.64.1.2')), (e: Error) => /refused the owner token/.test(e.message) && !e.message.includes(TOKEN))
  const dead: Deps = { fetch: (async () => { throw new TypeError('fetch failed') }) as never, tailscaleIp: () => '100.64.1.2', readToken: () => TOKEN, now: () => 0, confirm: async () => true }
  await assert.rejects(mint(opts({ port: 4999 }), dead), /Can't reach the server on 127\.0\.0\.1:4999/)
})

test('guard: the port, data folder, grant and listener are shown and confirmed before anything is sent; declining sends nothing', async () => {
  const s = fake({ root: OTHER })
  await assert.rejects(mint(opts({ owner: true, port: 4321, dataRoot: OTHER }), s.deps(() => '100.64.1.2', false)), /Cancelled\. Nothing was sent/)
  assert.deepEqual(s.calls, [])
  const shown = s.asked[0]!.join('\n')
  assert.match(shown, /127\.0\.0\.1:4321/)
  assert.ok(shown.includes(OTHER))
  assert.match(shown, /Full control of this server/)
  assert.match(shown, /no change/)
  assert.match(preflight(opts({ bind: true })).join('\n'), /will set this server's Tailscale listener/)
  assert.ok(!shown.includes(TOKEN))
})

test('guard: no Tailscale address and no --bind explains --bind and exits non-zero without changing the server', async () => {
  const s = fake()
  const e = await mint(opts(), s.deps(() => { throw new Error('tailscale must not be called') })).catch((x) => x)
  assert.ok(e instanceof Fail && /--bind/.test(e.message) && /no Tailscale address/i.test(e.message))
  assert.deepEqual(s.calls.map((c) => c.method + c.path), ['GET/api/bind']) // no PUT, no pair/start
})

test('guard: without a terminal the prompt is refused unless --yes is given', async () => {
  const had = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY')
  Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true })
  const log = console.log
  console.log = () => {}
  try {
    await assert.rejects(ask(['x'], opts()), (e: Error) => e instanceof Fail && /--yes/.test(e.message))
    assert.equal(await ask(['x'], opts({ yes: true })), true)
  } finally { console.log = log; if (had) Object.defineProperty(process.stdin, 'isTTY', had); else delete (process.stdin as { isTTY?: boolean }).isTTY }
})

test('guard: the server on the port must prove it owns the data root the token came from; anything else, or no answer, sends the token nowhere', async () => {
  for (const health of ['other', 'tunnel', 'old', 'noid', 'down'] as const) { // tunnel: a computer with the same user name has the same id
    const s = fake({ bound: '100.100.0.7', health })
    const e = await mint(opts(), s.deps(() => '')).catch((x) => x)
    assert.ok(e instanceof Fail, health)
    assert.deepEqual(s.calls, [], `${health}: nothing was sent`)
    assert.deepEqual(s.asked, [], `${health}: and nobody was asked to confirm a wrong server`)
    for (const h of s.health) assert.equal(h.auth, undefined, 'the health probe carries no token')
    if (health !== 'down') assert.ok(e.message.includes(ROOT) && /nothing was sent/.test(e.message), e.message)
    assert.ok(!e.message.includes(TOKEN))
  }
  // the matching server proceeds, and the probe went to loopback on the chosen port
  const ok = fake({ bound: '100.100.0.7' })
  await mint(opts({ port: 4100 }), ok.deps(() => ''))
  assert.deepEqual(ok.health.map((h) => h.url.replace(/\?.*/, '')), ['http://127.0.0.1:4100/health'])
  for (const h of ok.health) assert.equal(h.auth, undefined)
  assert.equal(ok.calls.length, 2)
})

test('--link: parses as an owner code and mints with scope mesh; it cannot be mixed with --code-only or --secrets', async () => {
  const p = parseArgs(['--link'], ENV) as Opts
  assert.deepEqual([p.link, p.owner], [true, true])
  assert.ok('error' in (parseArgs(['--link', '--code-only'], ENV) as object))
  assert.ok('error' in (parseArgs(['--link', '--secrets'], ENV) as object))
  assert.match(grantText({ owner: true, secrets: false, link: true }), /^A link for another Tabs server/)
  const s = fake({ bound: '100.100.0.7' })
  const out = (await mint(opts({ owner: true, link: true }), s.deps(() => ''))).join('\n')
  assert.deepEqual(s.calls[1]!.body, { url: 'http://100.100.0.7:4000', grant: 'owner', secrets: false, scope: 'mesh' })
  assert.match(out, /pnpm mesh-link/)
  assert.ok(!out.includes(TOKEN))
})

/** The terminal's half blocks back to pixels, read like a camera would. */
function readQr(lines: string[]): string | undefined {
  const jsQR = (createRequire(new URL('../packages/desktop/package.json', import.meta.url))('jsqr') as { default: (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null }).default
  const rows = lines.map((l) => l.replace(/\x1b\[[\d;]*m/g, '')), px = 4, w = rows[0]!.length * px, h = rows.length * 2 * px
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ch = rows[Math.floor(y / px / 2)]![Math.floor(x / px)]!, top = Math.floor(y / px) % 2 === 0
    const lit = ch === '\u2588' || (top ? ch === '\u2580' : ch === '\u2584')
    data.fill(lit ? 255 : 0, (y * w + x) * 4, (y * w + x) * 4 + 3); data[(y * w + x) * 4 + 3] = 255
  }
  return jsQR(data, w, h)?.data
}

test('mint --phone: the address an iPhone accepts (the name, not the number), and a QR code that decodes to the same link', async () => {
  const s = fake({ bound: '100.64.1.2' })
  const lines = await mint(opts({ phone: true }), s.deps(() => ''))
  assert.equal(s.calls.at(-1)!.body.phone, true)
  const out = lines.join('\n')
  assert.match(out, /Address:\s+http:\/\/box\.tail1\.ts\.net:4000/)
  assert.doesNotMatch(out, /100\.64\.1\.2/)
  assert.doesNotMatch(out, /tabs-daemon join/) // a phone has no terminal
  const link = /boathouse:\/\/join\?\S+/.exec(out)![0]
  const qr = lines.filter((l) => l.startsWith('\x1b[40;97m'))
  assert.equal(readQr(qr), link)
  assert.match(Buffer.from(new URL(link).searchParams.get('n')!, 'base64url').toString(), /"url":"http:\/\/box\.tail1\.ts\.net:4000","code":"123456"/)
  assert.deepEqual(terminalQr(link), qr)
})

test('mint without --phone prints no QR code: that code cannot pair a phone', async () => {
  const lines = await mint(opts(), fake({ bound: '100.64.1.2' }).deps(() => ''))
  assert.ok(!lines.some((l) => l.includes('\x1b')))
})

test('guard: a program that copies the data folder id, or passes on what the real server answered, gets no token and shows no code', async () => {
  for (const proof of ['none', 'junk', 'relayed'] as const) {
    for (const runner of [true, undefined]) {
      const s = fake({ bound: '100.100.0.7', proof })
      const e = await mint(opts({ runner }), s.deps(() => '')).catch((x) => x)
      assert.ok(e instanceof Fail && /did not prove/.test(e.message) && e.message.includes(ROOT), proof)
      assert.deepEqual(s.calls, [], `${proof}: nothing was sent`)
      assert.deepEqual(s.asked, [], `${proof}: and nobody was asked to confirm it`)
      for (const h of s.health) assert.equal(h.auth, undefined)
      assert.ok(!e.message.includes(TOKEN) && !e.message.includes(CLI))
    }
  }
  // A token in the environment is for the `tabs` command: here it must not stand in for the proof.
  const had = process.env.TABS_TOKEN
  process.env.TABS_TOKEN = 'x'.repeat(64)
  try { await assert.rejects(mint(opts(), fake({ bound: '100.100.0.7', proof: 'none' }).deps(() => '')), /did not prove/) } finally { if (had === undefined) delete process.env.TABS_TOKEN; else process.env.TABS_TOKEN = had }
  // No command token in the folder: nothing can be checked, so nothing is sent.
  const bare = mkdtempSync(join(tmpdir(), 'pair-'))
  try {
    const s = fake({ bound: '100.100.0.7', root: bare })
    await assert.rejects(mint(opts({ dataRoot: bare }), s.deps(() => '')), /did not prove/)
    assert.deepEqual(s.calls, [])
  } finally { rmSync(bare, { recursive: true, force: true }) }
})

test('--runner: mints a limited code with scope runner, and cannot be mixed with anything that widens it', async () => {
  assert.equal((parseArgs(['--runner'], ENV) as Opts).runner, true)
  for (const more of ['--owner', '--link', '--code-only', '--phone', '--secrets']) for (const args of [['--runner', more], [more, '--runner']]) assert.match((parseArgs(args, ENV) as { error: string }).error ?? '', /--runner cannot be combined/, args.join(' '))
  assert.match(grantText({ owner: false, secrets: false, runner: true }), /^Runs coding sessions for this server, and nothing else/)
  assert.match(preflight(opts({ runner: true })).join('\n'), /Runs coding sessions for this server, and nothing else/)
  assert.doesNotMatch(preflight(opts({ runner: true })).join('\n'), /must already be set/) // this computer needs no Tailscale address
  const s = fake({ bound: '100.100.0.7' })
  const out = (await mint(opts({ runner: true }), s.deps(() => ''))).join('\n')
  assert.deepEqual(s.calls[1]!.body, { url: 'http://100.100.0.7:4000', grant: 'device', secrets: false, scope: 'runner' })
  assert.match(out, /Runs coding sessions for this server, and nothing else/)
  assert.match(out, /join http:\/\/127\.0\.0\.1:4000 123456/)
  assert.match(out, /join http:\/\/100\.100\.0\.7:4000 123456/)
  assert.doesNotMatch(out, /boathouse:\/\/join/) // the app would read that link as "add my computer"
  assert.ok(!out.includes(TOKEN))
})

test('--runner: needs no Tailscale address for an account on this computer, and changes no listener without --bind', async () => {
  const s = fake()
  const out = (await mint(opts({ runner: true, port: 4100 }), s.deps(() => { throw new Error('tailscale must not be called') }))).join('\n')
  assert.deepEqual(s.calls.map((c) => c.method + c.path), ['GET/api/bind', 'POST/api/devices/pair/start'])
  assert.equal(s.calls[1]!.body.url, 'http://127.0.0.1:4100')
  assert.match(out, /join http:\/\/127\.0\.0\.1:4100 123456/)
  assert.doesNotMatch(out, /another computer/)
  const b = fake()
  await mint(opts({ runner: true, bind: true }), b.deps(() => '100.64.1.2'))
  assert.deepEqual(b.calls.map((c) => c.method + c.path), ['GET/api/bind', 'PUT/api/bind', 'POST/api/devices/pair/start'])
})

test('--runner: the hosted setup script passes flags this command takes, and finds the code in what it prints', async () => {
  const setup = readFileSync(new URL('../packaging/hosted/setup.sh', import.meta.url), 'utf8')
  const args = /out=\$\(tabs-server pair (--runner[^)]*?) 2>"\$TMP\/pair"\)/.exec(setup)![1]!.match(/'[^']*'|\S+/g)!.map((a) => a.replace(/^'|'$/g, ''))
  const o = parseArgs(args, { TABS_DATA_ROOT: ROOT }) as Opts & { error?: string }
  assert.equal(o.error, undefined)
  assert.deepEqual([o.runner, o.owner, o.secrets, o.yes, o.label], [true, false, false, true, 'Coding account'])
  const out = await mint(o, fake().deps(() => '100.64.1.2'))
  const sed = /code=\$\(sed -n 's\/(.*?)\/\\1\/p'/.exec(setup)![1]!.replace(/\\([()])/g, '$1')
  assert.deepEqual(out.join('\n').split('\n').map((l) => new RegExp(sed).exec(l)?.[1]).filter(Boolean), ['123456'])
})

test('the command: why it stopped is the first line on stderr, apart from what it shows first on stdout (the hosted setup script reads it there)', async () => {
  const root = folder(), s = fake({ root, status: 500 }), f = s.deps(() => '').fetch
  writeFileSync(join(root, 'server.json'), JSON.stringify({ token: TOKEN }))
  const srv = createServer((req, res) => { void f(`http://${req.headers.host}${req.url}`, { method: req.method, headers: { authorization: req.headers.authorization ?? '' } }).then(async (r) => res.writeHead(r.status).end(await r.text())) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    const args = ['--import', 'tsx', fileURLToPath(new URL('./pair.ts', import.meta.url)), '--runner', '--bind', '--yes', '--port', String((srv.address() as AddressInfo).port)]
    const env = { PATH: process.env.PATH, HOME: root, TABS_DATA_ROOT: root }
    const r = await new Promise<{ code: unknown; out: string; err: string }>((done) => execFile(process.execPath, args, { env, cwd: fileURLToPath(new URL('../packages/server', import.meta.url)), encoding: 'utf8' }, (e, out, err) => done({ code: e?.code, out, err })))
    assert.deepEqual([r.code, r.err], [1, 'The server said no (500).\n'])
    assert.match(r.out, /^\n  Server: +127\.0\.0\.1:/)
  } finally { srv.closeAllConnections(); srv.close() }
})
