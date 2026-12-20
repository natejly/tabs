import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { PermissionLevel, RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createMesh } from './mesh.js'
import { loadServers, mintCredential, saveServer, serversFile, urlKey } from './servers.js'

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
