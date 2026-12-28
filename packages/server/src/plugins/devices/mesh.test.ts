import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { MeshJoinResponse, MeshServer, MeshView } from '@tabs/protocol'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { open } from '../../secrets.js'
import { addMac, FakeClaude, makeCtx } from '../../testutil.js'
import { flushMeshOutbox, magicDnsOf, meshIdle, phoneAddress, pingPeers, setMeshEnv } from './mesh.js'

type Node = Awaited<ReturnType<typeof node>>
/** One in-process server on 127.0.0.1; `stop`/`start` take it offline and bring it back on the same port. */
async function node(name: string) {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  ctx.settings.put({ instanceName: name }, 'owner')
  const token = ensureToken(root)
  const app = createApp(ctx, token)
  let server: import('node:http').Server
  let port = 0
  const start = async () => { server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }) as import('node:http').Server; await new Promise((r) => server.once('listening', r)); port = (server.address() as AddressInfo).port }
  await start()
  const n = {
    ctx, root, token, get base() { return `http://127.0.0.1:${port}` },
    stop: async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)) },
    start,
    close: () => { server.closeAllConnections(); server.close(); cleanup() },
    req: (method: string, p: string, body?: unknown, tok: string | null = token) => fetch(n.base + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    json: async <T = any>(method: string, p: string, body?: unknown, tok: string | null = token): Promise<{ status: number; body: T }> => { const r = await n.req(method, p, body, tok); return { status: r.status, body: (await r.json().catch(() => null)) as T } }, // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  return n
}
const seen = new Set<string>() // every token and code the tests handle, for the audit check at the end

async function code(n: Node, o: { grant?: 'owner' | 'device'; scope?: 'code' | 'mesh' } = {}): Promise<string> {
  const r = await n.json<{ code: string }>('POST', '/api/devices/pair/start', { phone: true, url: 'http://100.64.0.9', grant: o.grant ?? 'device', ...(o.scope ? { scope: o.scope } : {}) })
  assert.equal(r.status, 200)
  seen.add(r.body.code)
  return r.body.code
}
async function pair(n: Node, platform = 'ios', o: { grant?: 'owner' | 'device'; scope?: 'code' | 'mesh' } = {}): Promise<{ deviceId: string; deviceToken: string }> {
  const r = await fetch(n.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: await code(n, o), label: 'Nate phone', platform }) })
  assert.equal(r.status, 200)
  const b = (await r.json()) as { deviceId: string; deviceToken: string }
  seen.add(b.deviceToken)
  return b
}
const link = async (a: Node, b: Node) => a.json<{ id: string; name: string }>('POST', '/api/mesh/peers', { url: b.base, code: await code(b, { grant: 'owner', scope: 'mesh' }), reverseUrl: a.base })
/** Our token for the peer, opened from the sealed record (what the server itself would send). */
const tokenFor = (a: Node, peerId: string): string => { const t = open(a.ctx.cfg.dataRoot, a.ctx.store<{ id: string; tokenSealed: string }>('mesh_peers').get(peerId)!.tokenSealed); seen.add(t); return t }
const idOf = async (n: Node) => ((await n.json<MeshView>('GET', '/api/mesh')).body.serverId)
const live = (n: Node) => n.ctx.store<{ id: string; revokedAt?: number; meshOrigin?: unknown }>('devices').list().filter((r) => !r.revokedAt)

test('link: only a mesh code links; a mesh token reaches only the peer routes; other tokens get nothing new', async () => {
  const a = await node('mac'), b = await node('sliger')
  try {
    const bId = await idOf(b)
    // a plain owner code and a code-scoped one are refused, and the token they minted on B is released
    const plain = await a.json('POST', '/api/mesh/peers', { url: b.base, code: await code(b, { grant: 'owner' }) })
    assert.equal(plain.status, 400)
    assert.match(plain.body.error, /pnpm pair --link/)
    const scoped = await a.json('POST', '/api/mesh/peers', { url: b.base, code: await code(b, { grant: 'owner', scope: 'code' }) })
    assert.equal(scoped.status, 400)
    assert.equal(live(b).length, 0)
    assert.equal((await b.json('POST', '/api/devices/pair/start', { phone: true, url: 'http://100.64.0.9', grant: 'device', scope: 'mesh' })).status, 400) // a link code is an owner code
    assert.equal((await a.json('POST', '/api/mesh/peers', { url: 'http://example.com', code: '1' })).status, 400) // http outside loopback and the tailnet
    assert.equal((await a.json('POST', '/api/mesh/peers', { url: b.base, code: '00000000' })).status, 400) // wrong code

    const ok = await link(a, b)
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.deepEqual([ok.body.id, ok.body.name], [bId, 'sliger'])
    assert.equal(JSON.stringify(ok.body).includes('tokenSealed'), false)
    assert.equal((await a.json<unknown[]>('GET', '/api/mesh/peers')).body.length, 1)
    const back = await b.json<{ id: string }[]>('GET', '/api/mesh/peers') // B holds a token for A too (hello)
    assert.deepEqual(back.body.map((p) => p.id), [await idOf(a)])
    assert.equal((await a.json('POST', '/api/mesh/peers', { url: a.base, code: await code(a, { grant: 'owner', scope: 'mesh' }) })).status, 400) // not itself

    // A's link token for B: reaches /api/mesh/self and nothing else
    const lt = tokenFor(a, bId)
    assert.equal((await b.json('GET', '/api/mesh/self', undefined, lt)).status, 200)
    for (const p of ['/api/agents', '/api/settings', '/api/mesh', '/api/mesh/peers', '/api/devices']) assert.ok([401, 403].includes((await b.json('GET', p, undefined, lt)).status), p)
    assert.equal((await b.json('POST', '/api/mesh/join', {}, lt)).status, 403)
    assert.equal((await b.json('POST', '/api/mesh/peers', { url: a.base, code: '1' }, lt)).status, 403)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, lt)).status, 200) // its own upkeep
    // no token, and a code-scoped token
    assert.equal((await b.json('GET', '/api/mesh', undefined, null)).status, 401)
    assert.equal((await b.json('GET', '/api/mesh/self', undefined, null)).status, 401)
    const cs = await pair(b, 'linux', { grant: 'owner', scope: 'code' })
    for (const p of ['/api/mesh', '/api/mesh/self', '/api/mesh/peers']) assert.equal((await b.json('GET', p, undefined, cs.deviceToken)).status, 403, p)
    // an unlinked owner-grant device with no scope is not a peer either
    const og = await pair(b, 'linux', { grant: 'owner' })
    assert.equal((await b.json('GET', '/api/mesh/self', undefined, og.deviceToken)).status, 403)
    // a phone cannot link or unlink
    const ph = await pair(a)
    assert.equal((await a.json('POST', '/api/mesh/peers', { url: b.base, code: '1' }, ph.deviceToken)).status, 403)
    assert.equal((await a.json('DELETE', `/api/mesh/peers/${bId}`, undefined, ph.deviceToken)).status, 403)
    assert.equal((await a.json('PUT', '/api/mesh/self', { main: true }, ph.deviceToken)).status, 403)
    // main flag
    assert.equal((await a.json('PUT', '/api/mesh/self', { main: true })).body.main, true)
    assert.equal((await b.json<MeshView>('GET', '/api/mesh')).body.servers[0]!.main, false)
  } finally { a.close(); b.close() }
})

test('self lists the https serve name before the plain-http tailnet addresses', async () => {
  const a = await node('mac')
  try {
    setMeshEnv(a.ctx, { dns: 'mac.tail1234.ts.net', tailnetIp: '100.64.1.2', port: 4100 })
    assert.equal((await a.json('POST', '/api/devices/pair/start', { url: 'https://mac.tail1234.ts.net' })).status, 200)
    const res = await a.json<MeshView>('GET', '/api/mesh') // the owner reads its own entry here; /api/mesh/self takes a link token only
    assert.equal(res.status, 200)
    const self = res.body.servers.find((s) => s.self)!
    assert.deepEqual(self.addresses.map((x) => x.kind), ['serve', 'magicdns', 'tailnet'])
  } finally { a.close() }
})

test('a phone code carries the server\'s Tailscale name: an iPhone refuses plain http to a bare number', async () => {
  const a = await node('mac')
  const start = async (url: string, phone = true) => (await a.json<{ url: string }>('POST', '/api/devices/pair/start', { url, phone })).body.url
  try {
    setMeshEnv(a.ctx, { dns: 'mac.tail1234.ts.net', tailnetIp: '100.64.1.2', port: 4100 })
    assert.equal(await start('http://100.64.1.2:4100'), 'http://mac.tail1234.ts.net:4100')
    assert.equal(await start('http://100.64.1.2:4100', false), 'http://100.64.1.2:4100', 'a computer keeps the number')
    assert.equal(await start('https://mac.tail1234.ts.net'), 'https://mac.tail1234.ts.net')
    assert.equal(await start('http://100.64.9.9:4100'), 'http://100.64.9.9:4100', 'not this server\'s own address')
    setMeshEnv(a.ctx, { dns: null, tailnetIp: '100.64.1.2', port: 4100 })
    assert.equal(await start('http://100.64.1.2:4100'), 'http://100.64.1.2:4100', 'no name: the number is all there is')
    assert.equal(await phoneAddress(a.ctx, 'http://localhost:4100'), 'http://localhost:4100')
  } finally { a.close() }
  const st = (on: boolean | undefined) => ({ Self: { DNSName: 'mac.tail1234.ts.net.' }, CurrentTailnet: { MagicDNSEnabled: on } })
  assert.deepEqual([magicDnsOf(st(true)), magicDnsOf(st(undefined)), magicDnsOf(st(false)), magicDnsOf({}), magicDnsOf(null)], ['mac.tail1234.ts.net', 'mac.tail1234.ts.net', undefined, undefined, undefined])
})

test('the iPhone app may use plain http to the addresses a phone code carries, and to nothing else', () => {
  const read = (f: string) => fs.readFileSync(new URL(`../../../../../ios/${f}`, import.meta.url), 'utf8')
  const plist = read('Tabs/Resources/Info.plist'), yml = read('project.yml') // the project file generates the plist
  for (const k of ['100.64.0.0/10', 'ts.net']) {
    assert.match(plist, new RegExp(`<key>${k.replaceAll('.', '\\.')}</key>\\s*<dict>\\s*<key>NSExceptionAllowsInsecureHTTPLoads</key>\\s*<true/>`), k)
    assert.ok(yml.includes(`            ${k}:\n`), k)
  }
  assert.doesNotMatch(plist + yml, /NSAllowsArbitraryLoads/)
})

test('discovery and join: the phone sees both servers, joins once, and revoking on either side kills every token', async () => {
  const a = await node('mac'), b = await node('sliger')
  try {
    const aId = await idOf(a), bId = await idOf(b)
    assert.equal((await link(a, b)).status, 200)
    addMac(b.ctx, 'srv-box')
    setMeshEnv(b.ctx, { dns: 'sliger.tail1234.ts.net', tailnetIp: '100.64.1.2', port: 4100 })
    setMeshEnv(a.ctx, { dns: null, tailnetIp: null })
    const phone = await pair(a)
    const view = (await a.json<MeshView>('GET', '/api/mesh', undefined, phone.deviceToken)).body
    assert.equal(view.serverId, aId)
    assert.deepEqual(view.servers.map((s) => [s.id, s.self, s.online, s.kind]), [[aId, true, true, 'server'], [bId, false, true, 'server']])
    const sb = view.servers[1]!
    assert.deepEqual(sb.addresses.map((x) => [x.kind, x.url]), [['magicdns', 'http://sliger.tail1234.ts.net:4100'], ['tailnet', 'http://100.64.1.2:4100']])
    assert.deepEqual([sb.magicDns, sb.tailnetIp, sb.port], ['sliger.tail1234.ts.net', '100.64.1.2', 4100])
    assert.deepEqual(sb.computers.map((x) => [x.id, x.kind, x.online]), [['srv-box', 'computer', true]])
    assert.ok(view.servers.every((s) => s.addresses.every((x) => !/127\.0\.0\.1|localhost/.test(x.url)))) // never loopback

    // owner token has no device: nothing to vouch for
    const own = await a.json('POST', '/api/mesh/join', {})
    assert.equal(own.status, 400)
    assert.match(own.body.error, /Pair this client first/)
    assert.equal((await a.json('POST', '/api/mesh/join', {}, null)).status, 401)

    const join = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, phone.deviceToken)).body
    assert.equal(join.serverId, aId)
    assert.equal(join.servers[0]!.deviceToken, undefined) // the self entry carries no token
    const jb = join.servers[1]!
    assert.ok(jb.deviceToken && jb.deviceId && jb.expiresAt && !jb.error)
    seen.add(jb.deviceToken!)
    const me = await b.json('GET', '/api/devices/me', undefined, jb.deviceToken!)
    assert.deepEqual([me.status, me.body.label], [200, 'Nate phone'])
    assert.equal((await b.json('GET', '/api/agents', undefined, jb.deviceToken!)).status, 200) // an ordinary device on B
    assert.equal((await b.json('POST', '/api/mesh/join', {}, jb.deviceToken!)).status, 409) // join goes through the origin
    // idempotent: a second join rotates the token on the same row
    const again = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, phone.deviceToken)).body.servers[1]!
    seen.add(again.deviceToken!)
    assert.equal(again.deviceId, jb.deviceId)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, jb.deviceToken!)).status, 401)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, again.deviceToken!)).status, 200)
    assert.equal(live(b).filter((r) => r.meshOrigin).length, 1)

    // owner revokes the phone on A -> the token on B is dead
    assert.equal((await a.json('DELETE', `/api/devices/${phone.deviceId}`)).status, 200)
    await meshIdle(a.ctx)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, again.deviceToken!)).status, 401)
    assert.equal((await a.json('GET', '/api/devices/me', undefined, phone.deviceToken)).status, 401)

    // the other way: revoke the issued row on B -> the phone's token on A is dead too
    const phone2 = await pair(a)
    const j2 = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, phone2.deviceToken)).body.servers[1]!
    seen.add(j2.deviceToken!)
    assert.equal((await b.json('DELETE', `/api/devices/${j2.deviceId}`)).status, 200)
    await meshIdle(b.ctx)
    assert.equal((await a.json('GET', '/api/devices/me', undefined, phone2.deviceToken)).status, 401)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, j2.deviceToken!)).status, 401)
    assert.equal(a.ctx.store('mesh_outbox').list().length + b.ctx.store('mesh_outbox').list().length, 0)
    // a peer cannot revoke what it holds no token for
    const own2 = await pair(a)
    assert.equal((await a.json('POST', '/api/mesh/revoke', { server: aId, deviceId: own2.deviceId }, tokenFor(b, aId))).status, 404)
    assert.equal((await a.json('GET', '/api/devices/me', undefined, own2.deviceToken)).status, 200)
  } finally { a.close(); b.close() }
})

test('revoke while a server is offline waits in the outbox; unlinking cascades', async () => {
  const a = await node('mac'), b = await node('sliger')
  try {
    const bId = await idOf(b)
    assert.equal((await link(a, b)).status, 200)
    const phone = await pair(a)
    const jb = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, phone.deviceToken)).body.servers[1]!
    seen.add(jb.deviceToken!)
    // offline peer: GET /api/mesh says so, from what A last knew
    await b.stop()
    const down = (await a.json<MeshView>('GET', '/api/mesh', undefined, phone.deviceToken)).body.servers[1]!
    assert.deepEqual([down.id, down.online, down.name], [bId, false, 'sliger'])
    assert.equal((await a.json('DELETE', `/api/devices/${phone.deviceId}`)).status, 200)
    await meshIdle(a.ctx)
    assert.deepEqual(a.ctx.store<{ peer: string; deviceId: string }>('mesh_outbox').list().map((e) => [e.peer, e.deviceId]), [[bId, phone.deviceId]])
    await flushMeshOutbox(a.ctx) // still down: it stays queued
    assert.equal(a.ctx.store<{ tries: number }>('mesh_outbox').list()[0]!.tries >= 1, true)
    await b.start()
    await flushMeshOutbox(a.ctx)
    assert.equal(a.ctx.store('mesh_outbox').list().length, 0)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, jb.deviceToken!)).status, 401)

    // unlink: B's rows issued for A's clients die with the link
    const p2 = await pair(a)
    const j2 = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, p2.deviceToken)).body.servers[1]!
    seen.add(j2.deviceToken!)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, j2.deviceToken!)).status, 200)
    assert.equal((await a.json('DELETE', `/api/mesh/peers/${bId}`)).status, 200)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, j2.deviceToken!)).status, 401)
    assert.equal((await a.json<unknown[]>('GET', '/api/mesh/peers')).body.length, 0)
    assert.equal((await b.json<unknown[]>('GET', '/api/mesh/peers')).body.length, 0)
    assert.equal((await a.json('GET', '/api/devices/me', undefined, p2.deviceToken)).status, 200) // the phone stays paired with A
    assert.equal((await a.json<MeshView>('GET', '/api/mesh', undefined, p2.deviceToken)).body.servers.length, 1)
    assert.equal((await a.json('DELETE', `/api/mesh/peers/${bId}`)).status, 404)

    // tokens and codes never reach the audit log or the peer table in the clear
    for (const n of [a, b]) {
      const audit = fs.readFileSync(path.join(n.root, 'audit.jsonl'), 'utf8')
      const peersJson = JSON.stringify(n.ctx.store('mesh_peers').list())
      for (const s of seen) { assert.equal(audit.includes(s), false, 'audit'); assert.equal(peersJson.includes(s), false, 'peers') }
      assert.match(audit, /mesh_linked|mesh_hello/)
    }
  } finally { a.close(); b.close() }
})

test('a link token goes only to an address that proves it is the linked server', async () => {
  const a = await node('mac'), b = await node('sliger'), other = await node('intruder')
  try {
    assert.equal((await link(a, b)).status, 200)
    const bId = await idOf(b), store = a.ctx.store<{ id: string; urls: string[]; proven?: true }>('mesh_peers')
    tokenFor(a, bId)
    assert.ok((await a.json<MeshView>('GET', '/api/mesh')).body.servers.find((s) => s.id === bId)?.online)
    assert.equal(store.get(bId)!.proven, true)
    // the same address now belongs to another Tabs server, and to something that is not Tabs at all
    const got: string[] = []
    const plain = (await import('node:http')).createServer((q, r) => { if (q.headers.authorization) got.push(q.url!); r.writeHead(404); r.end('nope') })
    await new Promise<void>((r) => plain.listen(0, '127.0.0.1', r))
    const failures = () => other.ctx.audit.list({ kinds: ['auth_failure'] }).length
    const before = failures()
    for (const url of [other.base, `http://127.0.0.1:${(plain.address() as AddressInfo).port}`]) {
      store.put({ ...store.get(bId)!, urls: [url] })
      await pingPeers(a.ctx)
      assert.equal(failures(), before, 'the other server never saw a token it had to refuse')
      assert.deepEqual(got, [])
    }
    store.put({ ...store.get(bId)!, urls: [other.base, b.base] }) // a wrong address first: the right one is still found
    await pingPeers(a.ctx)
    assert.ok((await a.json<MeshView>('GET', '/api/mesh')).body.servers.find((s) => s.id === bId)?.online)
    plain.close()
  } finally { a.close(); b.close(); other.close() }
})

/** Something at an address that is not the linked server; `got` is every request that brought it a token. */
async function stranger(answer: 'nothing' | 'other-tabs') {
  const got: string[] = []
  const srv = (await import('node:http')).createServer((q, r) => { if (q.headers.authorization) got.push(q.url!); r.writeHead(404, { 'content-type': 'application/json' }); r.end(answer === 'other-tabs' ? '{"error":"Unknown"}' : '') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  return { got, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => { srv.closeAllConnections(); srv.close() } }
}
type Rec = { id: string; urls: string[]; proven?: true }

test('port forwarding sends the link token to no address that cannot prove it is the linked server', async () => {
  const a = await node('mac'), b = await node('sliger'), x = await stranger('nothing')
  try {
    assert.equal((await link(a, b)).status, 200)
    const bId = await idOf(b), store = a.ctx.store<Rec>('mesh_peers')
    store.put({ ...store.get(bId)!, proven: true, urls: [x.url] })
    await a.json('GET', '/api/mesh/remote-ports')
    await a.json('POST', '/api/mesh/forward', { peer: bId, port: 5173 })
    assert.deepEqual(x.got, [])
  } finally { x.close(); a.close(); b.close() }
})

test('a link that never proved itself takes an old server only at the first address', async () => {
  const a = await node('mac'), b = await node('sliger'), x = await stranger('nothing')
  try {
    assert.equal((await link(a, b)).status, 200)
    const bId = await idOf(b), store = a.ctx.store<Rec>('mesh_peers')
    const { proven: _p, ...rec } = store.get(bId)!
    await b.stop()
    store.del(bId); store.put({ ...rec, urls: [b.base, x.url] })
    await pingPeers(a.ctx)
    assert.deepEqual(x.got, [])
  } finally { x.close(); a.close(); b.close() }
})

test('a revoke notice is kept while the server it is for sleeps, even if another Tabs server took one of its addresses', async () => {
  const a = await node('mac'), b = await node('sliger'), x = await stranger('other-tabs')
  try {
    assert.equal((await link(a, b)).status, 200)
    const bId = await idOf(b), store = a.ctx.store<Rec>('mesh_peers')
    const phone = await pair(a)
    seen.add((await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, phone.deviceToken)).body.servers[1]!.deviceToken!)
    await b.stop()
    store.put({ ...store.get(bId)!, urls: [x.url, b.base] })
    assert.equal((await a.json('DELETE', `/api/devices/${phone.deviceId}`)).status, 200)
    await meshIdle(a.ctx)
    assert.equal(a.ctx.store('mesh_outbox').list().length, 1)
  } finally { x.close(); a.close(); b.close() }
})

test('hello cannot take over another peer: a link row speaks only for its own server', async () => {
  const a = await node('mac'), b = await node('sliger'), c = await node('evil')
  try {
    const bId = await idOf(b), cId = await idOf(c)
    assert.equal((await link(a, b)).status, 200)
    assert.equal((await link(a, c)).status, 200)
    const cTokenForA = tokenFor(c, await idOf(a)) // what C presents to A
    const hello = (server: { id: string; name: string }) => a.json('POST', '/api/mesh/hello', { server, urls: [c.base], token: 'x'.repeat(40), expiresAt: Date.now() + 1e6 }, cTokenForA)
    assert.equal((await hello({ id: bId, name: 'sliger' })).status, 409) // claiming B
    assert.equal((await hello({ id: 'someone-else', name: 'renamed' })).status, 409) // C's own link row re-labelled
    assert.equal((await hello({ id: cId, name: 'evil' })).status, 200) // its own refresh is fine
    const phone = await pair(a)
    const join = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, phone.deviceToken)).body
    const jb = join.servers.find((s) => s.id === bId)!
    assert.ok(jb.deviceToken && !jb.error)
    assert.equal((await b.json('GET', '/api/devices/me', undefined, jb.deviceToken!)).status, 200) // issued by the real B
    assert.equal((await c.json('GET', '/api/devices/me', undefined, jb.deviceToken!)).status, 401)
  } finally { a.close(); b.close(); c.close() }
})

test('a computer that came in by itself and leaves ends what it got on the linked servers, and links nothing while it leaves', async () => {
  const a = await node('mac'), b = await node('sliger'), sha = (t: string) => createHash('sha256').update(t).digest('hex')
  let release!: () => void
  const held = new Promise<void>((f) => { release = f }), asked: string[] = []
  const slow = createServer((req, res) => { // a server that takes its time to say who it is
    asked.push(`${req.method} ${req.url}`)
    const say = (j: object) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(j)) }
    if (req.url === '/pair/complete') say({ deviceId: 'x', deviceToken: 'y'.repeat(64), expiresAt: 1, grant: 'owner', scope: 'mesh', secrets: false })
    else if (req.url === '/api/mesh/self') void held.then(() => say({ id: 'far', kind: 'server', name: 'far', addresses: [], computers: [] }))
    else say({ ok: true })
  })
  await new Promise<void>((f) => slow.listen(0, '127.0.0.1', f))
  const enter = (token: string, more: object = { alone: true }) => { const now = Date.now(); a.ctx.store('devices').put({ id: 'm1', label: 'box', platform: 'darwin', tokenHash: sha(token), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', names: ['nB', '100.64.0.9'], ...more } as never) }
  const leave = async (token: string) => assert.equal((await a.req('POST', '/api/devices/me/leave', undefined, token)).status, 200)
  try {
    await link(a, b)
    enter('t0', {}) // with a code, joined; then that sign-in ran out and it came in by itself
    const j = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, 't0')).body.servers.find((s) => s.deviceToken)!
    enter('t1', { alone: true, meshIssued: a.ctx.store<{ id: string; meshIssued?: string[] }>('devices').get('m1')!.meshIssued })
    assert.equal((await b.json('GET', '/api/settings', undefined, j.deviceToken!)).status, 200)
    await leave('t1'); await meshIdle(a.ctx)
    assert.equal((await b.json('GET', '/api/settings', undefined, j.deviceToken!)).status, 401)

    enter('t2')
    const linking = a.json('POST', '/api/mesh/peers', { url: `http://127.0.0.1:${(slow.address() as AddressInfo).port}`, code: '1' }, 't2')
    while (!asked.includes('GET /api/mesh/self')) await new Promise((f) => setTimeout(f, 5))
    await leave('t2')
    release()
    assert.equal((await linking).status, 400)
    assert.deepEqual(live(a).map((r) => r.id), a.ctx.store<{ id: string; linkRowId: string }>('mesh_peers').list().map((p) => p.linkRowId)) // the link with b only
  } finally { release(); slow.closeAllConnections(); slow.close(); a.close(); b.close() }
})

test('a computer that came in without a code gets no sign-in for the linked servers, and neither does what it added', async () => {
  const a = await node('mac'), b = await node('sliger'), sha = (t: string) => createHash('sha256').update(t).digest('hex'), now = Date.now()
  const row = (id: string, more: object) => a.ctx.store('devices').put({ id, label: id, platform: 'linux', tokenHash: sha(id), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', ...more } as never)
  try {
    await link(a, b)
    const before = live(b).length
    row('alone', { alone: true, names: ['nB'] }); row('child', { parentDeviceId: 'alone' }); row('m-phone', { platform: 'ios', parentDeviceId: 'child' }); row('coded', {})
    for (const id of ['alone', 'child', 'm-phone']) {
      const r = await a.json<{ error?: string }>('POST', '/api/mesh/join', {}, id)
      assert.equal(r.status, 409, id)
      assert.match(r.body.error!, /without a code.*pair it here with a code/i)
    }
    assert.equal(live(b).length, before)
    assert.ok((await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, 'coded')).body.servers.find((s) => s.deviceToken))
    row('alone', { names: ['nB'] }) // paired again with a code
    assert.ok((await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, 'm-phone')).body.servers.find((s) => s.deviceToken))
  } finally { a.close(); b.close() }
})

test('a linked server gives no sign-in to a computer its own owner removed or refused', async () => {
  const a = await node('mac'), b = await node('sliger'), sha = (t: string) => createHash('sha256').update(t).digest('hex'), now = Date.now()
  const row = (n: Node, id: string, more: object = {}) => n.ctx.store('devices').put({ id, label: id, platform: 'linux', tokenHash: sha(id), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', ...more } as never)
  const join = async () => (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, 'm1')).body.servers.find((s) => s.name === 'sliger')!
  try {
    await link(a, b)
    row(a, 'm1')
    row(b, 'm1')
    assert.equal((await b.json('DELETE', '/api/devices/m1')).status, 200)
    const no = await join()
    assert.equal(no.deviceToken, undefined)
    assert.match(no.error!, /said no to that computer/)
    row(b, 'm1') // paired there again with a code
    const had = (await join()).deviceToken
    assert.ok(had)
    assert.equal((await b.json('PUT', '/api/devices/pair/tailnet', { lists: { removed: [], refused: [['m1']], unsure: false } })).status, 200)
    assert.equal((await join()).deviceToken, undefined)
    assert.equal((await b.json('POST', '/api/mesh/issue', { originDeviceId: 'me', label: 'x', platform: 'linux' }, tokenFor(a, await idOf(b)))).status, 400) // an id no route can name
  } finally { a.close(); b.close() }
})

test('what an earlier sign-in got on the linked servers ends with the new one that took its place', async () => {
  const a = await node('mac'), b = await node('sliger'), redeem = async () => {
    const r = await fetch(a.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: await code(a, { grant: 'owner' }), label: 'box', platform: 'linux', machineId: 'm1' }) })
    assert.equal(r.status, 200)
    return ((await r.json()) as { deviceToken: string }).deviceToken
  }
  const works = async (t: string) => (await b.json('GET', '/api/settings', undefined, t)).status === 200
  try {
    await link(a, b)
    for (const end of ['leaves', 'runs out']) {
      const t = await redeem(), its = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, t)).body.servers.find((s) => s.deviceToken)!.deviceToken!
      if (end === 'leaves') assert.equal((await a.req('POST', '/api/devices/me/leave', undefined, t)).status, 200)
      else { const s = a.ctx.store<{ id: string; expiresAt?: number }>('devices'); s.put({ ...s.get('m1')!, expiresAt: 1 }) }
      await meshIdle(a.ctx)
      assert.ok(await works(its), end) // still good there
      await redeem()
      assert.equal((await a.json('DELETE', '/api/devices/m1')).status, 200)
      await meshIdle(a.ctx)
      assert.equal(await works(its), false, end)
    }
    await redeem()
    assert.equal(a.ctx.store<{ id: string; meshIssued?: string[] }>('devices').get('m1')!.meshIssued, undefined) // nothing of it is left there
  } finally { a.close(); b.close() }
})

test('undoing a link is no word about that computer: a new link code from there still works', async () => {
  const a = await node('mac'), b = await node('sliger')
  /** Over Tailscale the link row on `b` knows the computer of `a`; on loopback there is no such name. */
  const name = () => { for (const r of live(b)) b.ctx.store('devices').put({ ...r, names: ['100.64.0.9'] } as never) }
  const revoked = async (n: Node) => (await n.json<{ revoked: string[][] }>('GET', '/api/devices/pair/tailnet')).body.revoked
  try {
    const aId = await idOf(a), bId = await idOf(b)
    for (const undo of [() => a.json('DELETE', `/api/mesh/peers/${bId}`), () => b.json('DELETE', `/api/mesh/peers/${aId}`)]) {
      assert.equal((await link(a, b)).status, 200)
      name()
      assert.equal((await undo()).status, 200)
      await meshIdle(a.ctx); await meshIdle(b.ctx)
      assert.deepEqual([live(a), live(b)], [[], []])
      assert.deepEqual([await revoked(a), await revoked(b)], [[], []])
    }
    // Nor about a computer that had signed in through it.
    for (const undo of [() => a.json('DELETE', `/api/mesh/peers/${bId}`), () => b.json('DELETE', `/api/mesh/peers/${aId}`)]) {
      await link(a, b)
      const laptop = await pair(a, 'linux', { grant: 'owner' }), at = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, laptop.deviceToken)).body.servers.find((s) => s.id === bId)!
      assert.equal((await b.json('GET', '/api/devices/me', undefined, at.deviceToken!)).status, 200)
      assert.equal((await undo()).status, 200)
      await meshIdle(a.ctx); await meshIdle(b.ctx)
      assert.equal((await b.json('GET', '/api/devices/me', undefined, at.deviceToken!)).status, 401)
      assert.deepEqual((await b.json<{ ended: unknown[] }>('GET', '/api/devices/pair/tailnet')).body.ended, [])
    }
  } finally { a.close(); b.close() }
})

test('a link that is ended while the other server asks for a sign-in gives none', async () => {
  const a = await node('mac'), b = await node('sliger')
  try {
    await link(a, b)
    const token = tokenFor(a, await idOf(b)), aId = await idOf(a)
    const asking = request(`${b.base}/api/mesh/issue`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } }), said = new Promise<number>((f) => asking.once('response', (r) => { r.resume(); f(r.statusCode!) }))
    asking.flushHeaders() // it is let in now, and says what it wants after the link is gone
    await new Promise((f) => setTimeout(f, 100))
    assert.equal((await b.json('DELETE', `/api/mesh/peers/${aId}`)).status, 200)
    asking.end(JSON.stringify({ originDeviceId: 'd', label: 'x', platform: 'ios', grant: 'owner' }))
    assert.equal(await said, 403)
    assert.deepEqual(live(b), [])
  } finally { a.close(); b.close() }
})

test('a device revoked at a server gets nothing new there through the linked one it signed in with, also before that one heard of it', async () => {
  const a = await node('mac'), p = await node('sliger')
  const join = async (t: string) => (await p.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, t)).body.servers.find((s) => s.name === 'mac')!
  const ends = async (t: string, id: string) => assert.equal((await a.json('DELETE', `/api/devices/${(await a.json<{ deviceId: string }>('GET', '/api/devices/me', undefined, t)).body.deviceId}`)).status, 200, id)
  try {
    await link(a, p)
    const pId = await idOf(p)
    for (const [who, enter] of [['a phone', () => pair(p, 'ios', { grant: 'owner' })], ['a computer', () => pair(p, 'linux', { grant: 'owner' })]] as const) {
      const d = await enter(), first = (await join(d.deviceToken)).deviceToken!
      await p.stop()
      await ends(first, who) // the notice for p waits: it is off
      await meshIdle(a.ctx)
      await p.start()
      const again = await join(d.deviceToken) // before a's next round
      assert.equal(again.deviceToken, undefined, who)
      assert.match(again.error!, /said no to that computer/)
      await flushMeshOutbox(a.ctx)
      assert.equal((await p.json('GET', '/api/devices/me', undefined, d.deviceToken)).status, 401, who)
      assert.deepEqual(live(a).filter((r) => r.meshOrigin), [], who)
    }
    // The same computer paired there again: this server's no still stands, until it is paired here with a code. A new link between the two is no word about it, nor is its own server's Revoke.
    const redeem = async (n: Node) => { const r = await fetch(n.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: await code(n, { grant: 'owner' }), label: 'box', platform: 'linux', machineId: 'm1' }) }); assert.equal(r.status, 200); return ((await r.json()) as { deviceToken: string }).deviceToken }
    await ends((await join(await redeem(p))).deviceToken!, 'm1')
    await meshIdle(a.ctx)
    const asLink = await fetch(a.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: await code(a, { grant: 'owner', scope: 'code' }), label: 'box', platform: 'linux', machineId: 'm1' }) })
    assert.equal(asLink.status, 403) // nor by itself, under its own id
    const t = await redeem(p)
    assert.equal((await join(t)).deviceToken, undefined)
    await redeem(a)
    assert.ok((await join(t)).deviceToken)
    assert.equal((await p.json('DELETE', '/api/devices/m1')).status, 200)
    await meshIdle(p.ctx)
    const back = await redeem(p)
    assert.ok((await join(back)).deviceToken)
    assert.equal((await a.json('DELETE', `/api/mesh/peers/${pId}`)).status, 200)
    await meshIdle(a.ctx)
    assert.equal((await link(a, p)).status, 200)
    assert.ok((await join(back)).deviceToken)
  } finally { a.close(); p.close() }
})

test('one that came in without a code uses the ports of the linked servers through this one like any other with full control', async () => {
  const a = await node('mac'), b = await node('sliger'), sha = (t: string) => createHash('sha256').update(t).digest('hex'), now = Date.now()
  try {
    await link(a, b)
    const peer = await idOf(b), said: unknown[] = []
    for (const [id, more] of [['alone', { alone: true }], ['coded', {}]] as const) {
      a.ctx.store('devices').put({ id, label: id, platform: 'linux', tokenHash: sha(id), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', ...more } as never)
      assert.equal((await a.json('GET', '/api/mesh/remote-ports', undefined, id)).status, 200, id)
      said.push(await a.json('POST', '/api/mesh/forward', { peer, port: 5173 }, id))
    }
    assert.deepEqual(said[0], said[1])
  } finally { a.close(); b.close() }
})

/** Both ways, until nobody has anything to say. */
const settle = async (...n: Node[]) => { for (let i = 0; i < 4; i++) for (const x of n) { await flushMeshOutbox(x.ctx); await meshIdle(x.ctx) } }

test('a Revoke at a linked server ends there too what the device had added where it signed in, also if that joined before the notice arrived', async () => {
  for (const off of [false, true]) {
    const a = await node('mac'), p = await node('sliger')
    const enter = async (id: string, by = p.token) => { const c = (await p.json<{ code: string }>('POST', '/api/devices/pair/start', { url: 'http://100.64.0.9', grant: 'owner' }, by)).body.code; return (await p.json<{ deviceToken: string }>('POST', '/pair/complete', { code: c, label: id, platform: 'linux', machineId: id }, null)).body.deviceToken }
    const join = async (t: string) => (await p.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, t)).body.servers.find((s) => s.name === 'mac')!
    const works = async (n: Node, t: string) => (await n.json('GET', '/api/settings', undefined, t)).status === 200
    const real = globalThis.fetch, told = new Set<string>()
    globalThis.fetch = (u, o) => { if (String(u).endsWith('/api/mesh/revoke')) told.add(`${String(u).startsWith(a.base) ? 'mac' : 'sliger'} ${(JSON.parse(String(o!.body)) as { deviceId: string }).deviceId}`); return real(u, o) }
    try {
      await link(a, p)
      const laptop = await enter('m-laptop'), at = await join(laptop), other = await enter('m-other'), others = (await join(other)).deviceToken!
      const add = async () => { const t = await enter('m-second', laptop), third = await enter('m-third', t); return { t, third, at: (await join(t)).deviceToken!, thirdAt: (await join(third)).deviceToken! } }
      let x = off ? undefined : await add()
      if (off) await p.stop()
      assert.equal((await a.json('DELETE', `/api/devices/${at.deviceId}`)).status, 200)
      await meshIdle(a.ctx)
      if (off) { await p.start(); x = await add(); assert.ok(await works(a, x.at)) } // a cannot know yet whose it is
      await settle(a, p)
      assert.deepEqual([await works(p, laptop), await works(p, x!.t), await works(p, x!.third)], [false, false, false], `off ${off}`)
      assert.deepEqual([await works(a, at.deviceToken!), await works(a, x!.at), await works(a, x!.thirdAt)], [false, false, false], `off ${off}`)
      assert.deepEqual([await works(p, other), await works(a, others)], [true, true]) // nothing else
      assert.deepEqual([a.ctx.store('mesh_outbox').list(), p.ctx.store('mesh_outbox').list()], [[], []])
      // a named the laptop, so it is told only of what ended with it.
      assert.deepEqual([...told].sort(), ['mac m-second', 'mac m-third', 'sliger m-laptop'])
      const ends = (n: Node) => n.ctx.audit.list({ kinds: ['device_revoked'] }).length
      assert.deepEqual([ends(a), ends(p)], [3, 3])
      // Only a's own no holds there: it said nothing of the two the laptop had added, whose end was p's word.
      const ended = async (n: Node) => (await n.json<{ ended: { names: string[] }[] }>('GET', '/api/devices/pair/tailnet')).body.ended.map((e) => e.names)
      assert.deepEqual(await ended(a), [[at.deviceId, 'm-laptop']])
      assert.ok((await ended(p)).some((g) => g[0] === 'm-laptop')) // the owner's Revoke, though pressed at a: its server is not to run anything at p either
    } finally { globalThis.fetch = real; a.close(); p.close() }
  }
})

test('a link that a revoked device had made ends on both sides, though the other side is the one that told', async () => {
  const a = await node('mac'), p = await node('sliger')
  try {
    await link(a, p)
    const c = await code(p, { grant: 'owner' }), laptop = (await p.json<{ deviceToken: string }>('POST', '/pair/complete', { code: c, label: 'laptop', platform: 'linux', machineId: 'm-laptop' }, null)).body.deviceToken
    const at = (await p.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, laptop)).body.servers.find((s) => s.name === 'mac')!
    const row = p.ctx.store<{ id: string; linkRowId: string }>('mesh_peers').list()[0]!.linkRowId, rowsOfP = p.ctx.store<{ id: string }>('devices')
    rowsOfP.put({ ...rowsOfP.get(row)!, parentDeviceId: 'm-laptop' } as never) // the laptop linked the two
    assert.equal((await a.json('DELETE', `/api/devices/${at.deviceId}`)).status, 200)
    await settle(a, p)
    assert.deepEqual([live(a), live(p)], [[], []])
    assert.deepEqual([a.ctx.store('mesh_peers').list(), p.ctx.store('mesh_peers').list()], [[], []])
  } finally { a.close(); p.close() }
})

test('a revoked computer that had linked the two servers: what came in through that link ends on the linked server once that one is on again', async () => {
  const a = await node('mac'), p = await node('sliger')
  try {
    const laptop = await pair(a, 'linux', { grant: 'owner' })
    assert.equal((await a.json('POST', '/api/mesh/peers', { url: p.base, code: await code(p, { grant: 'owner', scope: 'mesh' }), reverseUrl: a.base }, laptop.deviceToken)).status, 200)
    const c = (await a.json<{ code: string }>('POST', '/api/devices/pair/start', { url: 'http://100.64.0.9', phone: true }, laptop.deviceToken)).body.code, phone = (await a.json<{ deviceToken: string }>('POST', '/pair/complete', { code: c, label: 'phone', platform: 'ios' }, null)).body.deviceToken
    const there: string[] = []
    for (const t of [laptop.deviceToken, phone]) there.push((await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, t)).body.servers.find((s) => s.name === 'sliger')!.deviceToken!)
    const works = () => Promise.all(there.map(async (t) => (await p.json('GET', '/api/devices/me', undefined, t)).status))
    assert.deepEqual(await works(), [200, 200])
    await p.stop()
    assert.equal((await a.json('DELETE', `/api/devices/${laptop.deviceId}`)).status, 200)
    await settle(a)
    await p.start()
    await settle(a, p)
    assert.deepEqual(await works(), [401, 401])
    assert.deepEqual([live(a), live(p), a.ctx.store('mesh_peers').list(), p.ctx.store('mesh_peers').list(), a.ctx.store('mesh_outbox').list()], [[], [], [], [], []])
    assert.equal((await link(a, p)).status, 200) // nothing of the old link is in the way of a new one
    // One that never comes back is given up on once the token has run out there.
    await p.stop()
    assert.equal((await a.json('DELETE', `/api/mesh/peers/${(await a.json<{ id: string }[]>('GET', '/api/mesh/peers')).body[0]!.id}`)).status, 200)
    const box = a.ctx.store<{ id: string; tries: number }>('mesh_outbox'), [e] = box.list()
    box.put({ ...e!, tries: 31 * 24 * 60 })
    await flushMeshOutbox(a.ctx)
    assert.deepEqual(box.list(), [])
  } finally { a.close(); p.close() }
})

test('a Revoke that comes from a linked server ends the links for coding sessions of that computer here too', async () => {
  const a = await node('mac'), p = await node('sliger'), sha = (t: string) => createHash('sha256').update(t).digest('hex'), now = Date.now(), at = ['100.64.0.9']
  try {
    await link(a, p)
    for (const [id, more] of [['m1', {}], ['l1', { scope: 'code' }]] as const) a.ctx.store('devices').put({ id, label: id, platform: 'linux', tokenHash: sha(id), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', names: at, ...more } as never)
    const there = (await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, 'm1')).body.servers.find((s) => s.name === 'sliger')!
    assert.equal((await p.json('DELETE', `/api/devices/${there.deviceId}`)).status, 200)
    await settle(p, a)
    assert.deepEqual([(await a.json('GET', '/api/devices/me', undefined, 'm1')).status, (await a.json('GET', '/api/claude-code/sessions', undefined, 'l1')).status], [401, 401])
  } finally { a.close(); p.close() }
})

test('one that paired without a code is paired with one after all: then it gets its sign-ins on the linked servers', async () => {
  const a = await node('mac'), b = await node('sliger'), sha = (t: string) => createHash('sha256').update(t).digest('hex'), now = Date.now(), at = '100.64.0.9'
  const from = (method: string, p: string, body: object, t?: string) => createApp(a.ctx, a.token).request(p, { method, headers: { 'content-type': 'application/json', host: '100.64.0.1:4000', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(body) }, { incoming: { socket: { remoteAddress: at } } })
  try {
    await link(a, b)
    a.ctx.store('devices').put({ id: 'm1', label: 'box', platform: 'linux', tokenHash: sha('t'), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', alone: true, names: [at] } as never)
    assert.equal((await a.json('POST', '/api/mesh/join', {}, 't')).status, 409)
    const { deviceToken } = (await (await from('POST', '/pair/complete', { code: await code(a, { grant: 'owner' }), label: 'box', platform: 'linux', machineId: 'm1' })).json()) as { deviceToken: string }
    assert.ok((await a.json<MeshJoinResponse>('POST', '/api/mesh/join', {}, deviceToken)).body.servers.find((s) => s.deviceToken))
  } finally { a.close(); b.close() }
})
