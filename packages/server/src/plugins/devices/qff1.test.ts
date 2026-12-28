import assert from 'node:assert/strict'
import http from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createHash, createHmac } from 'node:crypto'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureCliToken, ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { relayedAsPhone, RELAYED_PHONE_HEADER } from '../../auth.js'
import { ownerOrPhone } from '../claude-code/ownerphone.js'
import { startRelay } from '../sshenv/tunnel.js'
import { mintPairCode } from './index.js'

// QF-F1: remote, relay and phone routes. Real HTTP servers, so the socket address the server sees is real.
const TS = { 'tailscale-user-login': 'me@x.com' } // a loopback test request that looks like tailscaled's proxy
const json = { 'content-type': 'application/json' }

async function rig() {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}`
  const owner = { authorization: `Bearer ${token}`, ...json }
  const mint = async (body: Record<string, unknown> = {}) => (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ url: 'http://home.ts.net', ...body }) })).json()) as { code: string }
  const redeem = (code: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = TS, to = base) =>
    fetch(to + '/pair/complete', { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify({ code, label: 'Dev', platform: 'darwin', ...extra }) })
  const close = () => { server.close(); (server as unknown as Server).closeAllConnections(); cleanup() }
  return { ctx, base, port, owner, mint, redeem, close }
}

test('sec-5-01: a phone relayed over a link token is a device principal on the linked server, never the owner', async () => {
  const r = await rig()
  try {
    // The link: an owner-grant token limited to coding sessions, as `pairPeer` gets it.
    const link = (await (await r.redeem((await r.mint({ grant: 'owner', scope: 'code' })).code, { machineId: 'm-link' })).json()) as { deviceToken: string }
    const me = (headers: Record<string, string> = {}) => fetch(r.base + '/api/devices/me', { headers: { authorization: `Bearer ${link.deviceToken}`, ...headers } }).then((x) => x.json()) as Promise<{ grant?: string }>
    assert.equal((await me()).grant, 'owner') // the owner's own relayed request is still the owner's
    assert.equal((await me({ [RELAYED_PHONE_HEADER]: '1' })).grant, undefined) // the phone's is not
    assert.equal((await me({ [RELAYED_PHONE_HEADER]: '' })).grant, undefined) // any value of the header counts: fail closed
    // The real owner token is never downgraded by a header.
    const own = await fetch(r.base + '/api/devices/me', { headers: { authorization: r.owner.authorization, [RELAYED_PHONE_HEADER]: '1' } })
    assert.notEqual(own.status, 401)
  } finally { r.close() }
})

test('sec-5-01: the relay mark does not turn the tabs command token into a device (it stays refused)', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const cli = ensureCliToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    for (const path of ['/api/devices/me', '/api/settings', '/events']) {
      const plain = await fetch(base + path, { headers: { authorization: `Bearer ${cli}` } })
      const marked = await fetch(base + path, { headers: { authorization: `Bearer ${cli}`, [RELAYED_PHONE_HEADER]: '1' } })
      assert.equal(plain.status, 403, path)
      assert.equal(marked.status, 403, `${path} with the relay mark`)
      void plain.body?.cancel(); void marked.body?.cancel()
    }
  } finally { server.close(); (server as unknown as Server).closeAllConnections(); cleanup() }
  assert.deepEqual(relayedAsPhone({ kind: 'owner', via: 'cli' }, { req: { header: () => '1' } }), { kind: 'owner', via: 'cli' })
})

test('sec-5-01: the mapped principal passes the phone checks and not the owner checks; a plain device is untouched', () => {
  const noReq = { req: { header: () => undefined } }
  const withH = { req: { header: (n: string) => (n === RELAYED_PHONE_HEADER ? '1' : undefined) } }
  const grant = { kind: 'owner' as const, via: 'link-1', scope: 'code' as const }
  assert.deepEqual(relayedAsPhone(grant, noReq), grant)
  assert.deepEqual(relayedAsPhone(grant, withH), { kind: 'device', deviceId: 'link-1', platform: 'ios', scope: 'code' })
  assert.deepEqual(relayedAsPhone({ kind: 'owner' }, withH), { kind: 'owner' }) // the home owner token has no link to map
  assert.equal(relayedAsPhone(null, withH), null)
  const dev = { kind: 'device' as const, deviceId: 'd', platform: 'darwin' as const }
  assert.deepEqual(relayedAsPhone(dev, withH), dev)
  const ctx = { store: () => ({ get: (id: string) => (id === 'link-1' ? { id, platform: 'darwin' } : undefined) }) } as never // the link's own row: not a phone row
  const c = (p: unknown) => ({ get: () => p, json: (_b: unknown, s: 403) => ({ status: s }) as unknown as Response })
  assert.equal(ownerOrPhone(ctx, c(relayedAsPhone(grant, withH))), undefined)
  assert.ok(ownerOrPhone(ctx, c({ kind: 'device', deviceId: 'x', platform: 'darwin' })))
  assert.ok(ownerOrPhone(ctx, c({ kind: 'device', deviceId: 'gone', platform: 'ios' })), 'no row, no phone')
})

test('sec-5-09: only a code minted as a phone code pairs an ios device; the redeemer\'s claim alone grants nothing', async () => {
  const r = await rig()
  try {
    const plain = await r.redeem((await r.mint()).code, { platform: 'ios' })
    assert.equal(plain.status, 403)
    assert.ok(!r.ctx.store<{ platform: string }>('devices').list().some((d) => d.platform === 'ios'))
    const code = (await r.mint({ phone: true })).code
    const ok = await r.redeem(code, { platform: 'ios' })
    assert.equal(ok.status, 200) // the refused code above was not spent, and this one works
    assert.equal(r.ctx.store<{ platform: string }>('devices').list().filter((d) => d.platform === 'ios').length, 1)
    // A phone code still pairs a computer as what it says it is.
    assert.equal((await r.redeem((await r.mint({ phone: true })).code, { platform: 'linux', machineId: 'm-1' })).status, 200)
  } finally { r.close() }
})

test('sec-5-04 / sec-5-05: a host behind the SSH relay can pair with its own code; a forged identity cannot', async () => {
  const r = await rig()
  const relay = await startRelay(r.port)
  const via = `http://127.0.0.1:${relay.port}`
  try {
    // Before: the relay's x-forwarded-for made /pair/complete a 403 for the host's own daemon. Now the relay's own mark opens it for the code minted for it.
    const code = mintPairCode(r.ctx, 'http://127.0.0.1:47000', 'Remote box')
    const ok = await r.redeem(code, { platform: 'linux', machineId: 'm-ssh' }, {}, via)
    assert.equal(ok.status, 200, await ok.clone().text())
    // A client of the tunnel cannot pick its own identity: a Tailscale login header is dropped, so an ordinary code does not redeem through the tunnel.
    const other = (await r.mint()).code
    assert.equal((await r.redeem(other, { machineId: 'm-spoof' }, { 'tailscale-user-login': 'attacker@x.com' }, via)).status, 403)
    // Nor can it send the relay's mark itself (the relay replaces it), or send it straight to the server.
    assert.equal((await r.redeem(other, { machineId: 'm-spoof2' }, { 'x-tabs-relay': 'guess' }, via)).status, 403)
    const code2 = mintPairCode(r.ctx, 'http://127.0.0.1:47000', 'Remote box 2')
    assert.equal((await r.redeem(code2, { machineId: 'm-direct' }, { 'x-forwarded-for': '10.0.0.9', 'x-tabs-relay': 'guess' })).status, 403) // straight to the server with a guessed mark
    // Wrong code through the relay: still refused (the code stays required).
    assert.equal((await r.redeem('000000', { machineId: 'm-wrong' }, {}, via)).status, 400)
  } finally { relay.close(); r.close() }
})

test('sec-5-05: the relay forwards no Tailscale or forwarding identity a client sent', async () => {
  const seen: Record<string, unknown>[] = []
  const up = http.createServer((req, res) => { seen.push(req.headers); res.end('{}') })
  await new Promise<void>((res) => up.listen(0, '127.0.0.1', res))
  const relay = await startRelay((up.address() as AddressInfo).port)
  try {
    await fetch(`http://127.0.0.1:${relay.port}/`, { headers: { 'tailscale-user-login': 'x@y.z', 'Tailscale-User-Name': 'X', 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'evil', forwarded: 'for=1.2.3.4', 'x-real-ip': '1.2.3.4', 'x-tabs-relayed-phone': '1', 'x-keep': 'yes' } })
    const h = seen[0]!
    for (const k of ['tailscale-user-login', 'tailscale-user-name', 'x-forwarded-host', 'forwarded', 'x-real-ip', 'x-tabs-relayed-phone']) assert.equal(h[k], undefined, k)
    assert.equal(h['x-forwarded-for'], '10.255.255.254')
    assert.equal(h['x-keep'], 'yes')
    assert.match(String(h['x-tabs-relay']), /^[0-9a-f]{48}$/)
  } finally { relay.close(); up.close() }
})

test('sec-5-03: /device-proof answers only for a live device token, and only with the keyed answer', async () => {
  const r = await rig()
  try {
    const paired = (await (await r.redeem((await r.mint()).code, { machineId: 'm-proof' })).json()) as { deviceToken: string; deviceId: string }
    const key = createHash('sha256').update(paired.deviceToken).digest('hex')
    const nonce = 'ab'.repeat(16)
    const ask = (k: string, n = nonce) => fetch(`${r.base}/device-proof?k=${k}&nonce=${n}`)
    const good = await ask(key.slice(0, 12))
    assert.equal(good.status, 200)
    const said = (await good.json()) as { proof: string; at: string }
    assert.equal(said.proof, createHmac('sha256', key).update(nonce).digest('hex'))
    assert.equal(said.at, createHmac('sha256', key).update(`at:127.0.0.1:${nonce}`).digest('hex')) // the address the connection came in at, whatever the request says
    assert.equal(((await (await fetch(`${r.base}/device-proof?k=${key.slice(0, 12)}&nonce=${nonce}`, { headers: { 'x-forwarded-host': '100.64.0.9' } })).json()) as { at: string }).at, said.at)
    assert.equal((await ask('0'.repeat(12))).status, 404)
    assert.equal((await ask('zz')).status, 400)
    assert.equal((await ask(key.slice(0, 12), 'nothex')).status, 400)
    assert.equal((await ask(key.slice(0, 12), 'ab'.repeat(2))).status, 400) // too short a nonce
    await fetch(`${r.base}/api/devices/${paired.deviceId}`, { method: 'DELETE', headers: r.owner })
    const gone = await ask(key.slice(0, 12))
    assert.equal(gone.status, 404) // revoked: no proof
    assert.equal(((await gone.json()) as { revoked?: string }).revoked, createHmac('sha256', key).update(`revoked:${nonce}`).digest('hex'), 'but it says so, in a way only this server can')
    assert.equal(((await (await ask('0'.repeat(12))).json()) as { revoked?: string }).revoked, undefined)
  } finally { r.close() }
})

test('sec-5-10: a body over the cap is refused whatever its Content-Type', async () => {
  const r = await rig()
  try {
    const big = Buffer.alloc(65 * 1024 * 1024, 'a')
    for (const ct of ['text/plain', 'application/octet-stream', 'application/json', 'APPLICATION/X-WWW-FORM-URLENCODED']) {
      const res = await fetch(r.base + '/api/settings', { method: 'PUT', headers: { authorization: r.owner.authorization, 'content-type': ct }, body: big })
      assert.equal(res.status, 413, ct)
    }
  } finally { r.close() }
})

test('sec-5-10: a multipart Content-Type on a JSON route does not skip the cap', async () => {
  const r = await rig()
  try {
    const big = Buffer.alloc(66 * 1024 * 1024, 'a')
    for (const ct of ['multipart/form-data; boundary=x', 'Multipart/Form-Data; boundary=x']) {
      const res = await fetch(r.base + '/api/agents', { method: 'POST', headers: { authorization: r.owner.authorization, 'content-type': ct }, body: big })
      assert.equal(res.status, 413, ct)
      const chunked = await fetch(r.base + '/api/agents', { method: 'POST', headers: { authorization: r.owner.authorization, 'content-type': ct }, body: new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < 66; i++) c.enqueue(new Uint8Array(1024 * 1024)); c.close() } }), duplex: 'half' } as RequestInit).catch(() => null)
      if (chunked) assert.equal(chunked.status, 413, `${ct} chunked`)
    }
  } finally { r.close() }
})

test('sec-5-10: a streamed body with no Content-Length is capped too (the no-buffering half is proved by meetings.test.ts)', async () => {
  const r = await rig()
  try {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({ pull(c) { pulled += 1; c.enqueue(new Uint8Array(1024 * 1024)); if (pulled >= 200) c.close() } })
    const res = await fetch(r.base + '/api/settings', { method: 'PUT', headers: { authorization: r.owner.authorization, 'content-type': 'text/plain' }, body: stream, duplex: 'half' } as RequestInit).catch(() => null)
    if (res) assert.equal(res.status, 413)
    assert.ok(pulled < 200, `read ${pulled} MB`)
  } finally { r.close() }
})

const pairAs = async (r: Awaited<ReturnType<typeof rig>>, platform: string, id: string, phone = false) => {
  const j = (await (await r.redeem((await r.mint(phone ? { phone: true } : {})).code, { platform, machineId: id })).json()) as { deviceToken: string }
  return { authorization: `Bearer ${j.deviceToken}`, ...json }
}

test('sec-5-08: a paired device cannot switch on provider auto-updates or hide provider advisories', async () => {
  const r = await rig()
  try {
    const dev = await pairAs(r, 'darwin', 'm-set')
    const cur = (await (await fetch(r.base + '/api/settings', { headers: r.owner })).json()) as Record<string, unknown>
    const put = (h: Record<string, string>, patch: Record<string, unknown>) => fetch(r.base + '/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, ...patch }) })
    assert.equal((await put(dev, { autoUpdateProviders: !cur.autoUpdateProviders })).status, 403)
    assert.equal((await put(dev, { providerUpdateChecks: !cur.providerUpdateChecks })).status, 403)
    assert.equal((await put(r.owner, { autoUpdateProviders: !cur.autoUpdateProviders })).status, 200)
  } finally { r.close() }
})

test('sec-5-11: host pressure, leases and Live Activity tokens are for the app clients; tokens are checked and capped', async () => {
  const r = await rig()
  try {
    const mac = await pairAs(r, 'darwin', 'm-mac'), web = await pairAs(r, 'web', 'm-web'), phone = await pairAs(r, 'ios', 'm-ph', true)
    const bot = r.ctx.agents.ensureMain().id
    assert.equal((await fetch(r.base + '/api/health/pressure', { headers: web })).status, 403)
    assert.equal((await fetch(r.base + '/api/health/lease', { method: 'POST', headers: web, body: JSON.stringify({ scopes: ['x'] }) })).status, 403)
    assert.equal((await fetch(r.base + '/api/health/pressure', { headers: mac })).status, 200)
    assert.equal((await fetch(r.base + '/api/health/lease', { method: 'POST', headers: mac, body: JSON.stringify({ scopes: ['x'] }) })).status, 200)
    const tok = (h: Record<string, string>, id: string, method = 'PUT') => fetch(`${r.base}/api/live-activity/token/${id}`, { method, headers: h, body: method === 'PUT' ? JSON.stringify({ token: 'ab'.repeat(20) }) : undefined })
    assert.equal((await tok(web, bot)).status, 403)
    assert.equal((await tok(web, bot, 'DELETE')).status, 403)
    assert.equal((await fetch(r.base + '/api/live-activity/config', { headers: web })).status, 403)
    assert.equal((await tok(phone, 'no-such-bot')).status, 404, 'a Bot that does not exist gets no row')
    assert.equal((await tok(phone, bot)).status, 200)
    assert.equal((await fetch(r.base + '/api/live-activity/config', { headers: phone })).status, 200)
  } finally { r.close() }
})

test('sec-5-12: a caller who sends a fresh machine id every time still writes a bounded number of audit rows', async () => {
  const { bridgeRoutes } = await import('../../bridge.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const rows: Record<string, unknown>[] = []
    const app = bridgeRoutes(ctx.bridge, (kind, data) => { if (kind === 'auth_failure') rows.push(data) })
    for (let i = 0; i < 100; i++) assert.equal((await app.request('/hello', { method: 'POST', headers: { 'x-machine-id': `m-${i}`, authorization: 'Bearer nope' } })).status, 401)
    assert.ok(rows.length <= 5, `${rows.length} rows from one address`)
    const before = rows.length
    for (let i = 0; i < 20; i++) await app.request('/hello', { method: 'POST', headers: { 'x-machine-id': 'm-0', authorization: 'Bearer nope' } })
    assert.equal(rows.length, before, 'the same id is still once a minute')
  } finally { cleanup() }
})
