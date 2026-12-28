import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { PermissionLevel, RequestFrame, ResponseFrame } from '@tabs/protocol'
import { provenAddress } from '@tabs/protocol/proof'
import { createMesh } from './mesh.js'
import { appEntry, loadServers, mintCredential, removeServer, sameServer, saveServer, serveRules, serversFile, urlKey } from './servers.js'
import { createSpawnRegistry } from './spawnreg.js'
import { createSupervisorHost, supervisionAvailable } from './supervisor.js'

const body = (req: IncomingMessage) => new Promise<any>((res) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => res(s ? JSON.parse(s) : {})) })
const until = async (cond: () => boolean, ms = 8000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await new Promise((r) => setTimeout(r, 25)) } }

/** A stand-in for one server's /uc/* endpoints. `cred` is the credential it currently accepts; `asks` is the level it asks this computer to use. */
function stub(o: { cred: string; asks?: PermissionLevel | null; queue?: { id: string; frame: RequestFrame }[]; down?: boolean }) {
  const got = { hellos: 0, frames: [] as ResponseFrame[], unauthorized: 0, hits: 0 }
  const st = { ...o, queue: o.queue ?? [] }
  const watchers: ServerResponse[] = []
  const srv = createServer(async (req, res) => {
    got.hits++
    if (st.down) { res.writeHead(503).end(); return }
    if (req.headers.authorization !== `Bearer ${st.cred}`) { got.unauthorized++; res.writeHead(401).end(); return }
    if (req.url === '/uc/watch') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`event: config\ndata: ${JSON.stringify({ permission: st.asks ?? null })}\n\nevent: connected\ndata: {}\n\n`)
      watchers.push(res)
      return
    }
    const b = await body(req)
    if (req.url === '/uc/hello') got.hellos++
    if (req.url === '/uc/submit') got.frames.push(...b.frames)
    if (req.url === '/uc/poll') {
      for (const id of b.ackIds) { const i = st.queue.findIndex((q) => q.id === id); if (i >= 0) st.queue.splice(i, 1) }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ requests: st.queue.map((q) => ({ ...q, enqueuedAtMs: 0 })) }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
  })
  const notify = () => watchers.forEach((w) => w.write(`event: notify\ndata: {"pendingCount":${st.queue.length}}\n\n`))
  return {
    st, got, notify, srv, async listen() { await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); return `http://127.0.0.1:${(srv.address() as AddressInfo).port}` },
    close() { watchers.forEach((w) => w.destroy()); srv.closeAllConnections(); srv.close() },
  }
}

const exec = (id: string, command: string): { id: string; frame: RequestFrame } => ({ id: `q-${id}`, frame: { type: 'exec', requestId: id, kind: 'shell', command, timeoutSec: 10, authorizedBy: 'standing' } })
const root = realpathSync(mkdtempSync(join(tmpdir(), 'gb-mesh-')))
const mesh = (extra: Partial<Parameters<typeof createMesh>[0]> = {}, level: PermissionLevel = 'always', ceiling?: PermissionLevel) => createMesh({
  machineId: 'm1', log: () => {},
  hello: () => ({ label: 't', localRoot: root, supervised: false, localToolPermission: level, capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }),
  getSettings: () => ({ localToolPermission: level, localRoot: root, ...(ceiling ? { localToolPermissionCeiling: ceiling } : {}) }),
  transport: { safetyPollMs: 200, minBackoffMs: 50, maxBackoffMs: 100 },
  executor: { journal: null },
  ...extra,
})
const ran = (s: ReturnType<typeof stub>, id: string) => s.got.frames.some((f) => f.type === 'control' && f.requestId === id && f.event === 'exit' && f.exitCode === 0)

test('one daemon serves two servers; each result goes back to the server that asked', async () => {
  const a = stub({ cred: 'ca', queue: [exec('ra', 'echo a')] }), b = stub({ cred: 'cb', queue: [exec('rb', 'echo b')] })
  const [ua, ub] = [await a.listen(), await b.listen()]
  const m = mesh()
  try {
    m.sync([{ url: ua, credential: 'ca' }, { url: ub, credential: 'cb' }])
    await until(() => a.got.hellos > 0 && b.got.hellos > 0)
    a.notify(); b.notify()
    await until(() => ran(a, 'ra') && ran(b, 'rb'))
    assert.ok(!a.got.frames.some((f) => (f as { requestId: string }).requestId === 'rb'), 'a never sees b\'s request')
    assert.ok(!b.got.frames.some((f) => (f as { requestId: string }).requestId === 'ra'))
  } finally { await m.close(); a.close(); b.close() }
})

test('an unreachable or hostile server does not affect another', async () => {
  const bad = stub({ cred: 'x', down: true }), good = stub({ cred: 'g', queue: [exec('rg', 'echo ok')] })
  const [ub, ug] = [await bad.listen(), await good.listen()]
  const m = mesh()
  try {
    m.sync([{ url: ub, credential: 'x' }, { url: ug, credential: 'g' }, { url: 'http://127.0.0.1:1', credential: 'y' }]) // third: nothing listens
    await until(() => good.got.hellos > 0)
    good.notify()
    await until(() => ran(good, 'rg'))
    await until(() => bad.got.hits >= 3) // it keeps retrying on its own backoff
  } finally { await m.close(); bad.close(); good.close() }
})

test('each server applies its own level; a server cannot raise it above the local ceiling', async () => {
  const strict = stub({ cred: 's', asks: 'never', queue: [exec('r1', 'echo hi')] })
  const open = stub({ cred: 'o', asks: 'always', queue: [exec('r2', 'echo hi')] })
  const greedy = stub({ cred: 'g', asks: 'always', queue: [exec('r3', 'echo hi')] })
  const [us, uo, ug] = [await strict.listen(), await open.listen(), await greedy.listen()]
  const lenient = mesh({}, 'ask') // own level ask: 'always' from a server applies
  const capped = mesh({}, 'always', 'never') // ceiling never: nothing a server says helps
  try {
    lenient.sync([{ url: us, credential: 's' }, { url: uo, credential: 'o' }])
    capped.sync([{ url: ug, credential: 'g' }])
    await until(() => [strict, open, greedy].every((x) => x.got.hellos > 0))
    strict.notify(); open.notify(); greedy.notify()
    await until(() => ran(open, 'r2'))
    await until(() => strict.got.frames.some((f) => f.type === 'refused') && greedy.got.frames.some((f) => f.type === 'refused'))
    assert.ok(!ran(strict, 'r1') && !ran(greedy, 'r3'))
  } finally { await lenient.close(); await capped.close(); strict.close(); open.close(); greedy.close() }
})

test('a 401 re-mints for that server only; the other connection is untouched', async () => {
  const a = stub({ cred: 'a1' }), b = stub({ cred: 'b1' })
  const [ua, ub] = [await a.listen(), await b.listen()]
  let mintsA = 0, mintsB = 0
  const m = mesh()
  try {
    m.sync([{ url: ua, mint: async () => `a${++mintsA}` }, { url: ub, mint: async () => `b${++mintsB}` }])
    await until(() => a.got.hellos > 0 && b.got.hellos > 0)
    await new Promise((r) => setTimeout(r, 1100)) // past the re-mint gap: a 401 right after a mint now means a revoked computer and backs off to minutes (A24)
    a.st.cred = 'a2' // a's server forgot the credential; the daemon will present a1 on its next call
    a.notify(); a.srv.closeAllConnections()
    await until(() => mintsA >= 2 && a.got.hellos >= 2)
    assert.equal(mintsB, 1)
    assert.equal(b.got.unauthorized, 0)
  } finally { await m.close(); a.close(); b.close() }
})

test('a credential handed over by the app: 401 asks for a new one, which arrives through sync', async () => {
  const a = stub({ cred: 'old' })
  const ua = await a.listen()
  const asked: string[] = []
  const m = mesh({ needCredential: (u) => asked.push(u) })
  try {
    m.sync([{ url: ua, credential: 'bad' }])
    await until(() => asked.length > 0)
    a.st.cred = 'fresh'
    m.sync([{ url: ua, credential: 'fresh' }])
    await until(() => a.got.hellos > 0)
    assert.deepEqual(asked, [ua])
  } finally { await m.close(); a.close() }
})

test('sync adds and removes connections at runtime', async () => {
  const a = stub({ cred: 'a' }), b = stub({ cred: 'b' })
  const [ua, ub] = [await a.listen(), await b.listen()]
  const m = mesh()
  try {
    m.sync([{ url: ua, credential: 'a' }])
    await until(() => a.got.hellos > 0)
    assert.equal(b.got.hits, 0)
    m.sync([{ url: ua, credential: 'a' }, { url: ub + '/', credential: 'b' }]) // hot add
    await until(() => b.got.hellos > 0)
    assert.equal(m.urls().length, 2)
    m.sync([{ url: ub, credential: 'b' }]) // hot remove
    assert.equal(m.urls().length, 1)
    const hitsA = a.got.hits
    await new Promise((r) => setTimeout(r, 500))
    assert.equal(a.got.hits, hitsA, 'a left connection stops calling')
  } finally { await m.close(); a.close(); b.close() }
})

test('daemon-servers.json: load, upsert, 0600, junk ignored', () => {
  const r = realpathSync(mkdtempSync(join(tmpdir(), 'gb-srv-')))
  assert.deepEqual(loadServers(r), [])
  saveServer(r, { url: 'http://100.1.1.1:4000/', deviceToken: 't1', label: 'mac' })
  saveServer(r, { url: 'http://100.1.1.1:4000', deviceToken: 't2' }) // same server: replaced, not duplicated
  saveServer(r, { url: 'http://100.2.2.2:4000', deviceToken: 't3' })
  const l = loadServers(r)
  assert.equal(l.length, 2)
  assert.equal(l.find((e) => urlKey(e.url) === urlKey('http://100.1.1.1:4000'))!.deviceToken, 't2')
  assert.equal(statSync(serversFile(r)).mode & 0o777, 0o600)
})

test('mintCredential uses the device token and this machine id', async () => {
  let seen: { auth?: string; body?: unknown; url?: string } = {}
  const f = (async (url: string, init: RequestInit) => { seen = { url, auth: (init.headers as Record<string, string>).authorization, body: JSON.parse(init.body as string) }; return new Response(JSON.stringify({ credential: 'c9' })) }) as unknown as typeof fetch
  assert.equal(await mintCredential('http://h:4000/', 'devtok', 'm7', 'box', f), 'c9')
  assert.deepEqual(seen, { url: 'http://h:4000/api/uc/credential', auth: 'Bearer devtok', body: { machineId: 'm7', label: 'box' } })
})

test('hello carries the live spawns of that server; a lease with no server contact kills them', async () => {
  const root2 = realpathSync(mkdtempSync(join(tmpdir(), 'gb-lease-')))
  const sp: { id: string; frame: RequestFrame } = { id: 'q-sp', frame: { type: 'spawn', requestId: 'sp1', command: '/bin/sleep', args: ['30'], cwd: root2, authorizedBy: 'standing' } }
  const a = stub({ cred: 'ca', queue: [sp] })
  const hellos: any[] = []
  const origListen = a.srv.listeners('request')[0] as (...x: any[]) => void
  a.srv.removeAllListeners('request')
  a.srv.on('request', async (req: IncomingMessage, res: ServerResponse) => {
    if (req.url === '/uc/hello') { let s = ''; for await (const c of req) s += c; hellos.push(JSON.parse(s)); res.writeHead(200).end('{}'); return }
    origListen(req, res)
  })
  const ua = await a.listen()
  const m = mesh({ leaseMs: 800, leaseCheckMs: 100, hello: () => ({ label: 't', localRoot: root2, supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }) })
  try {
    m.sync([{ url: ua, credential: 'ca' }])
    await until(() => hellos.length > 0)
    a.notify()
    await until(() => a.got.frames.some((f) => f.type === 'control' && f.event === 'started'))
    a.srv.closeAllConnections() // reconnect: the next hello names the running spawn
    await until(() => hellos.some((h) => h.liveSpawns.includes('sp1')))
    a.st.down = true // the server is gone: no successful exchange from now on
    await new Promise((r) => setTimeout(r, 1500))
    a.st.down = false
    await until(() => a.got.frames.some((f) => f.type === 'control' && f.event === 'exit'), 20000) // each poll now measures host load first (P73): slower under a busy host
    const exit = a.got.frames.find((f) => f.type === 'control' && f.event === 'exit') as { signal?: string }
    assert.equal(exit.signal, 'SIGKILL', 'the lease killed the process')
    assert.ok(hellos.some((h) => Array.isArray(h.liveSpawns)), 'hello has liveSpawns')
  } finally { await m.close(); a.close() }
})

test('a spawn the owner started outlives the short lease: it keeps running while no server is in contact', async () => {
  const root2 = realpathSync(mkdtempSync(join(tmpdir(), 'gb-ownlease-')))
  const sp: { id: string; frame: RequestFrame } = { id: 'q-own', frame: { type: 'spawn', requestId: 'own1', command: '/bin/sleep', args: ['30'], cwd: root2, authorizedBy: 'approval' } }
  const a = stub({ cred: 'ca', queue: [sp] })
  const ua = await a.listen()
  const m = mesh({ leaseMs: 500, ownerLeaseMs: 60_000, leaseCheckMs: 100, hello: () => ({ label: 't', localRoot: root2, supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }) })
  try {
    m.sync([{ url: ua, credential: 'ca' }])
    a.notify()
    await until(() => a.got.frames.some((f) => f.type === 'control' && f.event === 'started'))
    a.st.down = true
    await new Promise((r) => setTimeout(r, 1500)) // three times the short lease
    assert.ok(!a.got.frames.some((f) => f.type === 'control' && f.event === 'exit'), 'still running')
    a.st.down = false
    const started = a.got.frames.find((f) => f.type === 'control' && f.event === 'started') as { pid: number }
    process.kill(started.pid, 0) // alive
    process.kill(started.pid, 'SIGKILL')
  } finally { await m.close(); a.close() }
})

test('with no owner lease set, an owner-started spawn is never killed by losing its server (only an explicit Stop ends it)', async () => {
  const root2 = realpathSync(mkdtempSync(join(tmpdir(), 'gb-nolease-')))
  const sp: { id: string; frame: RequestFrame } = { id: 'q-nl', frame: { type: 'spawn', requestId: 'nl1', command: '/bin/sleep', args: ['30'], cwd: root2, authorizedBy: 'approval' } }
  const a = stub({ cred: 'ca', queue: [sp] })
  const ua = await a.listen()
  const m = mesh({ leaseMs: 300, leaseCheckMs: 50, hello: () => ({ label: 't', localRoot: root2, supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }) })
  try {
    m.sync([{ url: ua, credential: 'ca' }])
    a.notify()
    await until(() => a.got.frames.some((f) => f.type === 'control' && f.event === 'started'))
    a.st.down = true // the server is gone, for ten times the short lease
    await new Promise((r) => setTimeout(r, 3000))
    assert.ok(!a.got.frames.some((f) => f.type === 'control' && f.event === 'exit'), 'still running')
    const started = a.got.frames.find((f) => f.type === 'control' && f.event === 'started') as { pid: number }
    process.kill(started.pid, 0) // alive
    process.kill(-started.pid, 'SIGKILL') // test cleanup: the spawn's own process group
  } finally { await m.close(); a.close() }
})

test('status: each server reports connecting, then connected, an error with its cause, and removal', async () => {
  const a = stub({ cred: 'ca' })
  const ua = await a.listen()
  const dead = stub({ cred: 'x' }), ud = await dead.listen(); dead.close() // a port nothing listens on (undici refuses port 1 outright)
  const seen: [string, string | null, string?][] = []
  const m = mesh({ onStatus: (url, s) => seen.push([url, s?.state ?? null, s?.error]) })
  try {
    m.sync([{ url: ua, credential: 'ca' }, { url: ud, credential: 'x' }])
    await until(() => seen.some(([u, s]) => u === ua && s === 'connected') && seen.some(([u, s]) => u === ud && s === 'error'))
    assert.deepEqual(seen.find(([u]) => u === ua)?.[1], 'connecting')
    assert.match(seen.find(([u, s]) => u === ud && s === 'error')![2]!, /ECONNREFUSED/) // the cause, not fetch's bare "fetch failed"
    m.sync([{ url: ua, credential: 'ca' }])
    assert.deepEqual(seen.at(-1), [ud, null, undefined])
  } finally { await m.close(); a.close() }
})

test('a re-join (new device token for the same address) reconnects with the new token instead of keeping the old mint', async () => {
  const a = stub({ cred: 'cred-old' })
  const ua = await a.listen()
  const m = mesh()
  try {
    m.sync([{ url: ua, key: 'k1', mint: async () => 'cred-old' }])
    await until(() => a.got.hellos === 1)
    a.st.cred = 'cred-new' // the server revoked the old pairing; the new token mints a new credential
    m.sync([{ url: ua, key: 'k2', mint: async () => 'cred-new' }])
    await until(() => a.got.hellos >= 2)
    m.sync([{ url: ua, key: 'k2', mint: async () => 'cred-new' }]) // same key: no churn
    const h = a.got.hellos
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(a.got.hellos, h)
  } finally { await m.close(); a.close() }
})

test('daemon-servers.json: an element that is not an entry stays (a mistyped key still holds a token); other addresses are read, safe ones only', () => {
  const r = realpathSync(mkdtempSync(join(tmpdir(), 'gb-srv2-')))
  const odd = { url: 'http://100.1.1.1:4000', token: 'HAND' }, ok = { url: 'http://100.2.2.2:4000', deviceToken: 't', also: ['https://b.tail.ts.net/', 'http://10.0.0.5:4000', 7], was: ['http://100.99.2.9:4000', 'http://10.0.0.6:4000'] }
  writeFileSync(serversFile(r), JSON.stringify([odd, ok, null]))
  const file = () => JSON.parse(readFileSync(serversFile(r), 'utf8')) as unknown[]
  assert.deepEqual(loadServers(r), [{ url: ok.url, deviceToken: 't', also: ['https://b.tail.ts.net'], was: ['http://100.99.2.9:4000'] }])
  saveServer(r, { url: 'http://100.99.3.3:4000', deviceToken: 't3' })
  assert.deepEqual(file(), [odd, ok, null, { url: 'http://100.99.3.3:4000', deviceToken: 't3' }])
  assert.equal(removeServer(r, ok.url)?.deviceToken, 't')
  assert.deepEqual(file(), [odd, null, { url: 'http://100.99.3.3:4000', deviceToken: 't3' }])
  // one pairing at two addresses: only the named one goes; what the app put there is the app's
  saveServer(r, { url: 'http://100.99.3.4:4000', deviceToken: 't3' }); saveServer(r, { url: 'http://100.99.3.5:4000', deviceToken: 't3', source: 'desktop' })
  removeServer(r, 'http://100.99.3.4:4000')
  assert.deepEqual(loadServers(r).map((e) => [e.url, e.was]), [['http://100.99.3.3:4000', ['http://100.99.3.4:4000']], ['http://100.99.3.5:4000', undefined]])
})

test('sameServer: the app\'s ids decide, then the token, then the own address; an address one only lists says nothing', () => {
  const [A, B] = ['http://100.1.1.1:4000', 'http://100.2.2.2:4000']
  assert.equal(sameServer({ url: A, id: 'x', key: 'k' }, { url: B, id: 'x' }), 3)
  assert.equal(sameServer({ url: A, id: 'x', key: 'k' }, { url: A, id: 'y', key: 'k' }), 0)
  assert.equal(sameServer({ url: A, id: 'x', key: 'k' }, { url: B, key: 'k' }), 2)
  assert.equal(sameServer({ url: `${A}/`, id: 'x', key: 'k' }, { url: A, key: 'dead' }), 1)
  assert.equal(sameServer({ url: 'http://127.0.0.1:4000' }, { url: 'http://localhost:4000' }), 1)
  const listed = { url: A, also: [B], was: [B] }
  assert.equal(sameServer(listed, { url: B }), 0)
})

test('appEntry: a pairing is the app\'s entry with that token, the first of two; an id stands for itself only while the list cannot say', () => {
  const r = realpathSync(mkdtempSync(join(tmpdir(), 'gb-entry-')))
  assert.equal(appEntry(r)({ id: 'x' })?.id, 'x')
  writeFileSync(join(r, 'settings.json'), JSON.stringify({ backends: [{ id: 'local', kind: 'local', token: '' }, { id: 'a', token: 'T' }, { id: 'twin', token: 'T' }, { id: 'b', token: 'U' }] }))
  const of = appEntry(r)
  assert.deepEqual([of({ token: 'T' })?.id, of({ id: 'twin' })?.id, of({ id: 'b' })?.id, of({ id: 'b', token: 'old' })?.id, of({ id: 'gone' }), of({ token: 'other' })], ['a', 'a', 'b', 'b', undefined, undefined])
  assert.equal(of({ id: 'a' })?.key, of({ token: 'T' })?.key)
  writeFileSync(join(r, 'settings.json'), '{ half')
  assert.equal(appEntry(r)({ id: 'gone' })?.id, 'gone')
})

test('serveRules: the entry the app has for a server decides, by id; without one the entry that has the address as its own; joined by hand there, it may; a list that is damaged or lost stops nothing', () => {
  const r = realpathSync(mkdtempSync(join(tmpdir(), 'gb-allow-')))
  const settings = (v: unknown) => writeFileSync(join(r, 'settings.json'), typeof v === 'string' ? v : JSON.stringify(v))
  const [A, B, C, D, NAME] = ['http://100.1.1.1:4000', 'http://100.2.2.2:4000', 'http://100.99.3.3:4000', 'http://100.4.4.4:4000', 'https://a.tail.ts.net']
  const may = (url: string, id?: string, at?: number, refused: string[] = []) => serveRules(r, new Set(refused))({ url, ...(id ? { id } : {}), ...(at === undefined ? {} : { at }) })
  assert.equal(may(A), false)
  settings({ backends: [{ id: 'local', kind: 'local', url: 'http://localhost:4000' }, { id: 'a', url: A, routes: [`${NAME}/`, B], was: ['http://100.1.1.9:4000'] }, { id: 'b', url: B, noServe: true }] })
  writeFileSync(serversFile(r), JSON.stringify([{ url: C, deviceToken: 't' }, { url: D, deviceToken: 't', source: 'desktop' }]))
  assert.deepEqual([may(A, 'a'), may(NAME, 'a'), may(A), may(NAME), may('http://100.1.1.9:4000'), may(C)], Array(6).fill(true))
  assert.deepEqual([may(B, 'b'), may(B), may(B, 'gone'), may(D), may(A, 'a', undefined, ['a']), may(A, undefined, undefined, ['a']), may(C, 'gone')], Array(7).fill(false)) // b's own no beats a's old route; what an entry started ends with it, also with a pairing from the terminal at its address
  assert.deepEqual([NAME, 'http://100.1.1.9:4000', A].map((url) => serveRules(r)({ url, own: true })), [false, false, true], 'a connection is spoken for by what has its address as its own')
  assert.equal(may(B, 'a'), true)
  settings({ backends: [{ id: 'one', url: A, token: 'T' }, { id: 'two', url: NAME, token: 'T', noServe: true }, { id: 'hand', url: 'https://c.tail.ts.net', token: 't', noServe: true }] })
  assert.deepEqual([may(A, 'one'), may(A), may(C, 'hand')], [false, false, true]) // one pairing listed twice: a no at either; joined in the terminal with this token: yes whatever the box says
  settings('{ half')
  assert.equal(may(B, 'b'), true)
  settings({}) // no app list: what an app handed over counts
  assert.equal(may(D), true)
  writeFileSync(join(r, 'settings.json.corrupt-1000'), '{ half') // the app put it aside and started a new list
  settings({ backends: [{ id: 'b', url: B, noServe: true }] })
  assert.deepEqual([may(A, 'a', 999), may(A, undefined, 999), may(A, 'a', 1001), may(A, 'a'), may(B, 'b', 999)], [true, true, false, false, false])
  writeFileSync(serversFile(r), '[ half')
  assert.equal(may(B, 'b'), true)
})

test('the same server at another address: one connection, and its coding session goes on', { skip: !supervisionAvailable() }, async () => {
  const root2 = realpathSync(mkdtempSync(join(tmpdir(), 'gb-move-')))
  const sp: { id: string; frame: RequestFrame } = { id: 'q-mv', frame: { type: 'spawn', requestId: 'mv1', command: '/bin/cat', args: [], cwd: root2, authorizedBy: 'approval', replay: true } }
  const a = stub({ cred: 'c', queue: [sp, exec('cmd1', `echo $$; while [ ! -e '${root2}/go' ]; do sleep 0.1; done; echo done`)] }), b = stub({ cred: 'c2' })
  const [ua, ub] = [await a.listen(), await b.listen()]
  const reg = createSpawnRegistry(root2, { bootId: 'b1' })
  const m = mesh({ executor: { journal: null, supervisor: createSupervisorHost(root2, reg), spawnGuard: { intent: (id, sid) => reg.intent(id, sid), spawned: () => {}, exited: (id) => reg.exited(id) } } })
  const started = () => a.got.frames.find((f) => f.type === 'control' && f.requestId === 'mv1' && f.event === 'started') as { pid: number } | undefined
  const alive = (pid = started()!.pid) => { try { process.kill(pid, 0); return true } catch { return false } }
  const said = (s: ReturnType<typeof stub>, id: string) => s.got.frames.flatMap((f) => (f.type === 'client' && f.requestId === id ? [f.chunk] : [])).join('')
  const cmdPid = () => Number((a.got.frames.find((f) => f.type === 'client' && f.requestId === 'cmd1') as { chunk: string } | undefined)?.chunk ?? 0)
  try {
    m.sync([{ url: ua, id: 'x', credential: 'c', also: [ub] }])
    await until(() => a.got.hellos > 0); a.notify()
    await until(() => !!started() && cmdPid() > 0)
    m.sync([{ url: ub, id: 'x', credential: 'c2', also: [ua] }])
    await until(() => b.got.hellos > 0)
    assert.deepEqual(m.urls(), [ub])
    assert.ok(alive() && alive(cmdPid()) && m.inflight === 2, 'neither the session nor the plain command is stopped')
    // the server hands out again what was not acknowledged when the address changed: it was handled already
    const typed = { type: 'spawn_ctl', requestId: 'in1', spawnId: 'mv1', op: 'stdin', data: 'hi\n' } as RequestFrame
    b.st.queue.push(...a.st.queue, { id: 'q-in1', frame: typed }, exec('cmd2', 'echo two')); b.notify()
    await until(() => ran(b, 'cmd2') && said(b, 'mv1').includes('hi'))
    writeFileSync(join(root2, 'go'), '')
    await until(() => ran(b, 'cmd1'))
    assert.equal(said(b, 'cmd1'), 'done\n')
    assert.ok(!b.got.frames.some((f) => f.type === 'control' && f.event === 'started' && f.requestId === 'mv1'), 'not started a second time')
    m.sync([]) // no longer served
    await until(() => !alive())
  } finally { await m.close(); await createSupervisorHost(root2, createSpawnRegistry(root2, { bootId: 'end' })).sweep(() => false); a.close(); b.close() } // a supervisor left behind would wait two days for a daemon
})

test('a server missing from the app\'s list keeps its connection while it is only away, and loses it when the owner said no', async () => {
  const a = stub({ cred: 'a' }), ua = await a.listen()
  let away = true
  const m = mesh({ onlyAway: () => away })
  try {
    m.sync([{ url: ua, credential: 'a' }])
    await until(() => a.got.hellos > 0)
    m.sync([])
    assert.deepEqual(m.urls(), [ua])
    away = false
    m.sync([])
    assert.deepEqual(m.urls(), [])
  } finally { await m.close(); a.close() }
})

test('the app lost its list and paired the server again: one connection, and what runs there goes on; an entry the owner removed takes its work with it', async () => {
  for (const lost of [true, false]) {
    const logs: string[] = [], a = stub({ cred: 'a', queue: [exec('long', 'sleep 30')] }), ua = await a.listen(), listed = new Set(['x1'])
    const m = mesh({ log: (l) => logs.push(l), onlyAway: () => lost, mayStill: () => lost, known: (id) => listed.has(id) })
    try {
      m.sync([{ url: ua, id: 'x1', key: 'old', credential: 'a' }])
      await until(() => a.got.hellos > 0); a.notify()
      await until(() => m.inflight === 1)
      listed.clear(); listed.add('x2'); a.st.cred = 'b'
      m.sync([{ url: ua, id: 'x2', key: 'new', credential: 'b' }])
      assert.deepEqual([m.urls(), m.inflight, logs.filter((l) => l.startsWith('joined')).length], [[ua], lost ? 1 : 0, lost ? 1 : 2])
      await until(() => a.got.hellos > 1)
    } finally { m.cancelAll(); await m.close(); a.close() }
  }
})

test('a server joined by hand whose address goes silent is reached at the next one that proves itself', async () => {
  const a = stub({ cred: 'c' }), b = stub({ cred: 'c' })
  const [ua, ub] = [await a.listen(), await b.listen()]
  let at = ua
  const m = mesh({ leaseMs: 600, leaseCheckMs: 100 })
  try {
    m.sync([{ url: ua, also: [ub], key: 'k', at: async () => at, mint: async () => 'c' }])
    await until(() => a.got.hellos > 0)
    a.close(); at = ub
    await until(() => b.got.hellos > 0)
    assert.deepEqual(m.urls(), [ua], 'still listed under the address the owner knows')
  } finally { await m.close(); b.close() }
})

test('this computer\'s own server that starts again on another port is found, also when no other address of it was known at the start', async () => {
  const a = stub({ cred: 'c' }), b = stub({ cred: 'c' })
  const [ua, ub] = [await a.listen(), await b.listen()]
  let at = ua
  const m = mesh({ leaseMs: 600, leaseCheckMs: 100 })
  try {
    for (const also of [undefined, []]) {
      m.sync([{ url: ua, own: true, ...(also ? { also } : {}), at: async () => at, mint: async () => 'c' }])
      await until(() => a.got.hellos > 0)
    }
    a.close(); at = ub
    await until(() => b.got.hellos > 0)
  } finally { await m.close(); b.close() }
})

test('this computer\'s own server and one joined at the same address are two entries: the one that is not there neither blocks nor hides the other', async () => {
  const a = stub({ cred: 'c' }), ua = await a.listen()
  const seen: string[] = []
  const m = mesh({ onStatus: (_u, s) => seen.push(s?.state ?? 'gone') })
  try {
    m.sync([{ url: ua, own: true, at: async () => { throw new Error('not proven') }, mint: async () => 'owner' }, { url: ua, key: 'k', mint: async () => 'c' }])
    await until(() => seen.includes('connected'))
    await new Promise((r) => setTimeout(r, 1500)) // the own one tried again
    assert.equal(seen.at(-1), 'connected')
    assert.equal(a.got.unauthorized, 0)
  } finally { await m.close(); a.close() }
})

test('a new credential that is refused at once is not replaced again without a pause: two connections to one server would go on like that for ever', async () => {
  const a = stub({ cred: 'nobody has this' }), ua = await a.listen()
  let asked = 0
  const m = mesh({ needCredential: () => { const credential = `c${++asked}`; setTimeout(() => m.sync([{ url: ua, id: 'x', credential }]), 5) } })
  try {
    m.sync([{ url: ua, id: 'x', credential: 'c0' }])
    await until(() => asked > 0)
    await new Promise((r) => setTimeout(r, 1500))
    assert.ok(asked <= 2 && a.got.hits < 12, `asked ${asked} times, ${a.got.hits} requests`)
  } finally { await m.close(); a.close() }
})

test('an address that one server only lists does not swap it with the server that is there', async () => {
  const a = stub({ cred: 'a' }), b = stub({ cred: 'b' }), [ua, ub] = [await a.listen(), await b.listen()]
  const m = mesh()
  try {
    m.sync([{ url: ua, id: 'a', credential: 'a', also: [ub] }])
    await until(() => a.got.hellos > 0)
    m.sync([{ url: ub, key: 'k', mint: async () => 'b' }, { url: ua, id: 'a', credential: 'a', also: [ub] }])
    await until(() => b.got.hellos > 0)
    assert.deepEqual(m.urls().sort(), [ua, ub].sort())
    await new Promise((r) => setTimeout(r, 300))
    assert.deepEqual([a.got.unauthorized, b.got.unauthorized, a.got.hellos], [0, 0, 1])
  } finally { await m.close(); a.close(); b.close() }
})
