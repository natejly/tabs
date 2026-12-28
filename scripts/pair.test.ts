import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { dataRootId } from '../packages/protocol/src/dataroot.js'
import { parseJoin } from '../packages/protocol/src/joinlink.js'
import { ask, Fail, grantText, mint, parseArgs, preflight, tailscaleIp, terminalQr, type Deps, type Opts } from './pair.js'

const ROOT = mkdtempSync(join(tmpdir(), 'pair-')), CLI = 'c'.repeat(40)
writeFileSync(join(ROOT, 'cli.json'), JSON.stringify({ token: CLI }))
after(() => rmSync(ROOT, { recursive: true, force: true }))
const ENV = { BOATHOUSE_DATA_ROOT: ROOT }
const TOKEN = 't'.repeat(64)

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
function fake(o: { bound?: string; restart?: boolean; status?: number; health?: 'ours' | 'other' | 'tunnel' | 'old' | 'noid' | 'down' } = {}) {
  const health: { url: string; auth?: string }[] = []
  const calls: { method: string; path: string; auth?: string; body?: any; url: string }[] = []
  let bound = o.bound
  const f = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    if (u.pathname === '/health') {
      health.push({ url, auth: (init.headers as Record<string, string> | undefined)?.authorization })
      if (o.health === 'down') throw new Error('ECONNREFUSED')
      return new Response(JSON.stringify({ ok: true, ...(o.health === 'noid' ? {} : { dataRootId: dataRootId(o.health === 'other' ? '/somewhere/else' : ROOT) }), ...(o.health === 'old' ? {} : { proof: createHmac('sha256', o.health === 'tunnel' ? 'x'.repeat(40) : CLI).update(`tabs-health:${u.port}:${u.searchParams.get('proof')}`).digest('hex') }) }))
    }
    const body = init.body ? JSON.parse(init.body as string) : undefined
    calls.push({ method: init.method!, path: u.pathname, auth: (init.headers as Record<string, string>).authorization, body, url })
    const json = (v: unknown, status = o.status ?? 200) => new Response(JSON.stringify(v), { status })
    if (u.pathname === '/api/bind' && init.method === 'GET') return json({ hosts: ['127.0.0.1'], ...(bound ? { tailnetIp: bound } : {}) })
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
  assert.deepEqual(s.calls[1]!.body, { host: '100.64.1.2' })
  assert.deepEqual(s.calls[2]!.body, { url: 'http://100.64.1.2:4000', grant: 'owner', secrets: true, label: 'Mac' })
  const out = lines.join('\n')
  assert.match(out, /Address:\s+http:\/\/100\.64\.1\.2:4000/)
  assert.match(out, /Code:\s+123456/)
  assert.match(out, /Full control of this server.*can use saved secrets/)
  assert.match(out, /expires in 5 minutes/)
  assert.match(out, /boathouse-daemon join http:\/\/100\.64\.1\.2:4000 123456/)
  const link = /boathouse:\/\/join\?\S+/.exec(out)?.[0]
  assert.deepEqual(parseJoin(link ?? '')?.map((n) => [n.url, n.code]), [['http://100.64.1.2:4000', '123456']])
  assert.ok(!out.includes(TOKEN)) // the token is only ever sent, never printed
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
  const s = fake()
  await assert.rejects(mint(opts({ owner: true, port: 4321 }), s.deps(() => '100.64.1.2', false)), /Cancelled\. Nothing was sent/)
  assert.deepEqual(s.calls, [])
  const shown = s.asked[0]!.join('\n')
  assert.match(shown, /127\.0\.0\.1:4321/)
  assert.ok(shown.includes(ROOT))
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
  assert.doesNotMatch(out, /boathouse-daemon join/) // a phone has no terminal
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
