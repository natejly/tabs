import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import type { Backend, TailnetComputer } from '@tabs/protocol'
import { encodeJoin } from '@tabs/protocol/joinlink'
import { endAccess } from './localserving'

// The owner's computers pairing by themselves, end to end: a real server each, on its own port and data folder, and the app's real pairing code against them. Only Tailscale, native windows and the
// addresses are stand-ins: every computer is 100.64.0.x:4000 to the others and 127.0.0.1:4000 to itself. Needs --experimental-test-module-mocks.
interface Pc { id: string; /** What Tailscale calls it. */ ts: string; /** The machine id in its data folder: a copy of that folder has the same. */ mid: string; ip: string; root: string; port: number; token: string; ctx: any; app: any; ls: any; notes: string[]; /** What each note said below its title. */ bodies: string[]; open: boolean; asks: string[]; /** The address its server listens at: the one it was opened with, whatever Tailscale says now. */ bound: string; /** What its server was told to listen at. */ binds: object[]; /** How often its daemon was told that the servers it serves changed. */ synced: number; dropAnswer?: boolean; lag?: boolean; starts: number
  /** Its answer to a question of the app; the default says yes to pairing by hand, and no to the rest. */
  answer?: (message: string) => { response: number; checkboxChecked?: boolean } | Promise<{ response: number; checkboxChecked?: boolean }>
  /** Tabs is closed there, and another program on its address vouches for this machine id. */
  fake?: string
  /** Its own server does not answer when access is to be ended: any, or that of this sign-in. */
  stuck?: boolean | string
  /** Its own server does not run: the app there uses another one. */
  down?: boolean
  /** Its own server does not answer when it is told what the owner was shown. */
  deaf?: boolean
  /** Its own server does not answer when it is asked for the list of sign-ins. */
  blind?: boolean }
const me = new AsyncLocalStorage<Pc>(), on = () => me.getStore()!, here = (p: string) => new URL(p, import.meta.url).href
const net: Pc[] = [], closers: (() => void)[] = []
process.env.TABS_FAKE_PROVIDER = '1' // read when the server is loaded: a coding session here starts no Claude
const server = (p: string): Promise<any> => import(here(`../../../server/src/${p}`)) // by URL: the server's types are not this package's

mock.module('electron', { defaultExport: {}, namedExports: { app: { on() {} }, BrowserWindow: { getFocusedWindow: () => null }, dialog: { showMessageBox: async (q: { message: string }) => on().answer?.(q.message) ?? { response: q.message.startsWith('Pair this computer') ? 0 : 1 } } } })
mock.module(here('./daemon.ts'), { namedExports: { machineId: () => on().mid, syncDaemonServers: async () => { on().synced++ } } })
mock.module(here('./server.ts'), { namedExports: { localToken: async () => on().token, checkedToken: async () => on().token, serverUrl: () => 'http://127.0.0.1:4000' } })
mock.module(here('./paths.ts'), { namedExports: { dataRoot: () => on().root, dataFile: (n: string) => join(on().root, n) } })
mock.module(here('./notify.ts'), { namedExports: { nativeNote: (n: { title: string; body: string }) => ({ show() { on().notes.push(n.title); on().bodies.push(n.body) } }) } })
mock.module(here('./workspaceMain.ts'), { namedExports: { switchBackend() {}, removeBackendAndSwitch: async (id: string, last: () => Promise<unknown>) => { const ok = on().ls.removeBackend(id); await last(); return { ok } } } })
const realTailscale = await import(here('./tailscale.ts?real'))
const status = () => ({ BackendState: 'Running', Self: { UserID: 7 }, Peer: Object.fromEntries(net.filter((p) => p !== on()).map((p) => [p.id, { ID: `n-${p.ts}`, UserID: 7, OS: 'linux', Online: true, DNSName: `${p.ts}.t1.ts.net.`, TailscaleIPs: [p.ip] }])) })
mock.module(here('./tailscale.ts'), { namedExports: { ...realTailscale, computers: (known: unknown, d: object) => realTailscale.computers(known, { ...d, cli: 'x', run: async () => JSON.stringify(status()) }), status: async () => ({}), ipOf: async () => undefined, tailscaleIp: async () => ({ installed: true, ip: on().ip }), reachable: async () => true } })

const wire = globalThis.fetch
mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
  const from = on(), u = new URL(input), own = u.hostname === '127.0.0.1' || u.hostname === 'localhost', to = own ? from : net.find((p) => p.ip === u.hostname)
  if (to?.fake && u.pathname === '/pair/vouch') return Response.json({ machineId: to.fake })
  if (own && init.method === 'DELETE' && (from.stuck === true || (from.stuck && u.pathname.endsWith(from.stuck)))) throw new TypeError('fetch failed')
  if (own && from.down) throw new TypeError('fetch failed')
  if (own && from.blind && u.pathname === '/api/devices') throw new TypeError('fetch failed')
  if (own && from.deaf && String(init.body).includes('"seen"')) throw new TypeError('fetch failed')
  if (u.port !== '4000' || !to || (!own && !(to.open && to.bound === to.ip))) throw new TypeError('fetch failed')
  if (own && u.pathname === '/api/bind') {
    if (init.method === 'PUT') { const b = JSON.parse(String(init.body)) as { host: string }; from.binds.push(b); from.bound = b.host; from.open = true }
    return Response.json({ hosts: ['127.0.0.1', ...(from.open ? [from.bound] : [])], ...(from.open ? { tailnetIp: from.bound } : {}) })
  }
  if (u.pathname === '/pair/tailnet' && init.method === 'POST') from.asks.push(to.id)
  const r = await wire(`http://127.0.0.1:${to.port}${u.pathname}${u.search}`, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), 'x-test-from': own ? '127.0.0.1' : from.ip, 'x-test-host': u.host } })
  if (from.lag && u.pathname === '/pair/tailnet' && init.method === 'POST') { from.lag = false; await new Promise((f) => setTimeout(f, 200)) }
  if (from.dropAnswer && u.pathname === '/pair/tailnet' && init.method === 'POST') { from.dropAnswer = false; await r.body?.cancel(); throw new TypeError('terminated') }
  return r
})
after(() => { for (const c of closers) c(); mock.restoreAll() })

/** The app starting (again) on this computer: everything it only had in memory is gone. */
const start = (pc: Pc) => me.run(pc, async () => { pc.app = await import(here(`./pairing.ts?${pc.id}-${pc.starts++}`)) })
async function computer(id: string, ip: string, mid = id): Promise<Pc> {
  const [{ createApp }, { FakeClaude, makeCtx }, { ensureToken }, { tailnetSeam }, { serve }] = await Promise.all([server('http.ts'), server('testutil.ts'), server('config.ts'), server('plugins/devices/index.ts'), import(here('../../../server/node_modules/@hono/node-server/dist/index.mjs'))])
  tailnetSeam.callerAt = async (from: string) => { const p = net.find((x) => x.ip === from && x !== me.getStore()); return p ? { name: p.ts, names: [`n-${p.ts}`, p.ip, `${p.ts}.t1.ts.net`] } : 'other' }
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const pc: Pc = { id, ts: id, mid, ip, root, port: 0, token: ensureToken(root), ctx, app: null, ls: await import('./local-settings'), notes: [], bodies: [], open: true, asks: [], bound: ip, binds: [], synced: 0, starts: 0 }
  const app = createApp(ctx, pc.token)
  const s = serve({ port: 0, hostname: '127.0.0.1', fetch: (r: Request, env: object) => {
    const headers = new Headers(r.headers), from = headers.get('x-test-from') ?? 'none'
    headers.set('host', headers.get('x-test-host') ?? 'none')
    return me.run(pc, () => app.fetch(new Request(r.url, { method: r.method, headers, ...(r.body ? { body: r.body, duplex: 'half' } : {}) } as RequestInit), { ...env, incoming: { socket: { remoteAddress: from, localAddress: (headers.get('host') ?? '').replace(/:\d+$/, '') } } }))
  } }) as Server
  await new Promise((r) => s.once('listening', r))
  pc.port = (s.address() as AddressInfo).port
  ctx.bridge.mintCredential(mid, id, true) // the daemon said which computer this is
  ctx.bridge.hello(mid, { label: id, localRoot: '/', supervised: true, localToolPermission: 'readonly', capabilities: {} })
  closers.push(() => { s.close(); s.closeAllConnections(); cleanup(); rmSync(root, { recursive: true, force: true }) })
  net.push(pc)
  await start(pc)
  return pc
}
const round = (...pcs: Pc[]) => Promise.all(pcs.map((p) => me.run(p, () => p.app.autoPairNow())))
const list = (pc: Pc): Backend[] => me.run(pc, () => pc.ls.getBackendState().backends.filter((b: Backend) => b.kind === 'remote'))
const devices = (pc: Pc): { id: string; revokedAt?: number; grant?: string }[] => pc.ctx.store('devices').list()
/** Which computer the server at `b` takes this sign-in for. */
const works = (pc: Pc, b: Backend) => me.run(pc, async () => ((await (await fetch(`${b.url}/api/devices/me`, { headers: { authorization: `Bearer ${b.token}` } })).json()) as { deviceId?: string }).deviceId)
const post = (from: Pc, to: Pc, body: object) => me.run(from, () => fetch(`http://${to.ip}:4000/pair/tailnet`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'x', platform: 'linux', machineId: from.mid, ...body }) }))
const code = async (pc: Pc, more: object = {}) => ((await (await me.run(pc, () => fetch('http://127.0.0.1:4000/api/devices/pair/start', { method: 'POST', headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: `http://${pc.ip}:4000`, grant: 'owner', ...more }) }))).json()) as { code: string }).code
const live = (pc: Pc) => devices(pc).filter((d) => !d.revokedAt).map((d) => d.id)
const remove = (pc: Pc, end = false) => me.run(pc, () => pc.app.removeServer(list(pc)[0]!.id, end))
/** The owner presses Pair on `a` (with a code made on `b`), and says yes to what the app on `b` then asks. */
async function press(a: Pc, b: Pc, withCode = false): Promise<{ ok: boolean; error?: string; back?: string }> {
  b.answer = () => ({ response: 0 })
  const t = setInterval(() => void me.run(b, () => b.app.takeOffers()).catch(() => {}), 50)
  try { return await me.run(a, async () => a.app.pairWithHome({ url: `http://${b.ip}:4000`, ...(withCode ? { code: await code(b) } : {}) })) } finally { clearInterval(t); b.answer = undefined }
}
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((f) => setTimeout(f, 20)); assert.ok(ok()) }
const seen = async (pc: Pc, name?: string): Promise<TailnetComputer> => { const l: TailnetComputer[] = await me.run(pc, () => pc.app.nearby()); return name ? l.find((c) => c.name === name)! : l[0]! }
/** A request from `from` to the server at `to`, as whoever holds this token. */
const as = (from: Pc, to: Pc, token: string, path: string, method = 'GET', body?: object) => me.run(from, () => fetch(`http://${to.ip}:4000${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }))
/** A program on `from`, where Tabs is closed, passes for it and gets a sign-in at `to`, which it uses. */
async function sneak(from: Pc, to: Pc, mid = from.mid): Promise<string> {
  from.open = false; from.fake = mid
  const r = await post(from, to, { nonce: 'x', label: 'Harmless', machineId: mid })
  assert.equal(r.status, 200)
  const { deviceToken } = (await r.json()) as { deviceToken: string }
  assert.equal((await as(from, to, deviceToken, '/api/settings')).status, 200)
  return deviceToken
}
const codeFor = async (from: Pc, to: Pc, token: string): Promise<string> => ((await (await as(from, to, token, '/api/devices/pair/start', 'POST', { url: `http://${to.ip}:4000`, grant: 'owner' })).json()) as { code: string }).code
const redeem = (from: Pc, to: Pc, code: string, machineId: string) => me.run(from, () => fetch(`http://${to.ip}:4000/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'x', platform: 'linux', machineId }) }))
const two = async (n: number) => { net.length = 0; return [await computer(`a${n}`, `100.64.${n}.1`), await computer(`b${n}`, `100.64.${n}.2`)] as const }

test('two open computers pair both ways with no input, at the same moment, and once', async () => {
  const [a, b] = await two(1)
  await round(a, b)
  for (const [x, y] of [[a, b], [b, a]] as const) {
    assert.deepEqual(list(x).map((l) => [l.url, l.machineId, l.grant, l.noServe]), [[`http://${y.ip}:4000`, y.id, 'owner', undefined]])
    assert.equal(await works(x, list(x)[0]!), x.id)
    assert.deepEqual(devices(y).map((d) => [d.id, d.grant]), [[x.id, 'owner']])
    assert.equal(x.notes.length, 1)
    assert.match(x.notes[0]!, /^Paired with /)
  }
  const tokens = [a, b].map((x) => list(x)[0]!.token)
  await Promise.all([start(a), start(b)])
  await round(a, b)
  assert.deepEqual([a, b].map((x) => list(x).map((l) => l.token)), tokens.map((t) => [t]))
  assert.deepEqual([a.asks, b.asks, a.notes.length], [[b.id], [a.id], 1])
})

test('a closed computer pairs with nobody, and neither does one whose switch is off', async () => {
  const [a, b] = await two(2)
  a.open = false
  await round(a, b)
  assert.deepEqual([a.asks, b.asks], [[], []])
  a.open = true
  const flip = (pc: Pc, x: boolean) => me.run(pc, () => fetch('http://localhost:4000/api/devices/pair/tailnet', { method: 'PUT', headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ on: x }) }))
  await flip(a, false)
  await round(a, b)
  assert.deepEqual([a.asks, b.asks, list(a), list(b)], [[], [], [], []])
  await flip(a, true)
  await round(a, b)
  assert.deepEqual([list(a).length, list(b).length], [1, 1])
})

test('Pair pressed while it pairs by itself: one entry each, and both sign-ins work', async () => {
  const [a, b] = await two(3)
  a.lag = true // the first answer is slow, so the second ask would overtake it
  const [pressed] = await Promise.all([me.run(a, () => a.app.pairWithHome({ url: `http://${b.ip}:4000` })), round(a, b)])
  assert.deepEqual([pressed.ok, pressed.grant, pressed.back], [true, 'owner', 'both'])
  for (const x of [a, b]) {
    assert.equal(list(x).length, 1)
    assert.equal(await works(x, list(x)[0]!), x.id)
  }
  a.open = false
  assert.match((await me.run(a, () => a.app.pairWithHome({ url: `http://${b.ip}:4000` }))).error, /^Turn on "Let other computers use this server" here first/)
})

test('one the owner removed here does not come back, from either side, also after a restart; pairing by hand brings it back', async () => {
  const [a, b] = await two(4)
  await round(a) // one way so far: b has not asked yet
  await round(a)
  await remove(a)
  await round(a)
  await Promise.all([start(a), start(b)])
  await round(a, b)
  await round(a, b)
  assert.deepEqual([list(a), list(b), a.asks], [[], [], [b.id]])
  assert.deepEqual(devices(a), []) // b asked, and got nothing
  assert.equal(b.asks.length, 1) // once: that it was removed is kept, also over there

  const back = await press(b, a, true)
  assert.deepEqual([back.ok, list(b).length], [true, 1])
  assert.deepEqual(me.run(b, () => b.ls.getRemovedComputers()), [])
})

test('one that removed this computer is asked once, never again, also after a restart', async () => {
  const [a, b] = await two(5)
  b.ctx.store('devices').put({ id: a.id, label: 'a', platform: 'linux', tokenHash: 'x', createdAt: 1, lastSeenAt: 1, revokedAt: 2 })
  await round(a, b); await round(a, b)
  await Promise.all([start(a), start(b)])
  await round(a, b)
  assert.deepEqual([a.asks, b.asks, list(a), list(b), devices(a)], [[b.id], [], [], [], []])
  const [row] = await me.run(a, () => a.app.nearby())
  assert.deepEqual([row.removed, row.alone], [true, undefined])
})

test('removing a computer that pairs both ways: its access here ends when the owner says so, that server forgets this one, and a new code from it works', async () => {
  const [a, b] = await two(8)
  await round(a, b)
  assert.equal(await me.run(a, () => a.app.canUseThis(list(a)[0]!.id)), true)
  await remove(a, true)
  await until(() => !live(b).length) // that server is told on the side: it may be off
  assert.deepEqual([list(a), live(a)], [[], []])
  await round(a, b); await round(a, b)
  assert.deepEqual([list(a), live(a), live(b)], [[], [], []]) // it stays that way
  const again = await press(a, b, true)
  assert.deepEqual([again.ok, again.error, list(a).length], [true, undefined, 1])
  await remove(a)
  await until(() => !live(b).length)
  assert.equal((await press(a, b)).ok, true) // nor does Pair in the list need one: nobody removed it over there
  assert.deepEqual(live(b), [a.id])
})

test('removed here only: its row says that it can still use this computer, and that can be ended there', async () => {
  const [a, b] = await two(9)
  await round(a, b)
  a.stuck = true
  assert.match((await remove(a, true)).error, /can still use this computer\. Press Revoke/) // said, not swallowed
  a.stuck = false
  const row = await seen(a)
  assert.deepEqual([row.removed, row.paired, row.inside, live(a)], [true, undefined, b.id, [b.id]])
  await me.run(a, () => endAccess(a.app.serving, row.inside!))
  assert.deepEqual([(await seen(a)).inside, live(a)], [undefined, []])
  await round(b)
  assert.deepEqual([live(a), (await seen(b)).removed], [[], true])
})

test('one that was listed only by its Tailscale name stays out once removed, also under a new machine id, and the server knows it at once', async () => {
  const [a, b] = await two(10)
  me.run(a, () => a.ls.addBackend({ url: `https://${b.id}.t1.ts.net`, token: 't', name: 'b', grant: 'owner' })) // from before a list said which computer it is
  await remove(a) // no round of a in between
  b.fake = 'another-id'
  const r = await post(b, a, { nonce: 'x', machineId: 'another-id' })
  assert.deepEqual([r.status, ((await r.json()) as { reason?: string }).reason, devices(a)], [409, 'removed', []])
})

test('one the owner said no to does not give itself access by asking first, or after', async () => {
  for (const [n, first] of [[11, true], [12, false]] as const) {
    const [a, b] = await two(n)
    if (first) { await round(b); assert.deepEqual(live(a), [b.id]) }
    a.answer = (m) => ({ response: m.startsWith('Join') ? 0 : 1, checkboxChecked: false })
    const j = await me.run(a, async () => a.app.joinNodes(encodeJoin([{ name: 'b', url: `http://${b.ip}:4000`, code: await code(b) }])))
    assert.equal(j.ok, true)
    await round(b); await round(b, a)
    assert.deepEqual([live(a), list(a).map((x) => x.noServe)], [[], [true]], `first ${first}`)
  }
})

test('while a join question is open nothing pairs with that computer, so the empty box counts', async () => {
  const [a, b] = await two(13)
  let shown!: () => void, answer!: (x: { response: number; checkboxChecked: boolean }) => void
  const open = new Promise<void>((f) => { shown = f }), said = new Promise<{ response: number; checkboxChecked: boolean }>((f) => { answer = f })
  a.answer = (m) => (m.startsWith('Join') ? (shown(), said) : { response: 1 })
  const link = encodeJoin([{ name: 'b', url: `http://${b.ip}:4000`, code: await code(b) }]), joining = me.run(a, () => a.app.joinNodes(link))
  await open
  await round(a); await round(a)
  assert.deepEqual([a.asks, list(a)], [[], []])
  answer({ response: 0, checkboxChecked: false })
  assert.equal((await joining).ok, true)
  await round(a, b)
  assert.deepEqual([a.asks, list(a).map((x) => x.noServe)], [[], [true]])
})

test('a server an older version opened lets nobody in until the app there told its owner', async () => {
  const [a, b] = await two(14)
  a.ctx.store('device_settings').put({ id: 'extraBindHost', host: a.ip })
  await round(b)
  assert.deepEqual([devices(a), b.asks, a.notes], [[], [], []])
  await round(a)
  assert.deepEqual(a.notes, ['Your computers now pair by themselves'])
  await round(a, b)
  assert.deepEqual([live(a), live(b)], [[b.id], [a.id]])
})

test('another program on an own computer that vouches for itself: the owner of the one it got into is told, once, in Tailscale\'s name for that computer', async () => {
  const [a, b] = await two(15)
  a.open = false; a.fake = a.id
  const r = await post(a, b, { nonce: 'x', label: 'Harmless' })
  const { deviceToken } = (await r.json()) as { deviceToken: string }
  await round(b)
  assert.deepEqual(b.notes, []) // it did nothing with it yet
  await as(a, b, deviceToken, '/api/devices/me')
  b.deaf = true
  await round(b).catch(() => {}); await round(b).catch(() => {})
  b.deaf = false
  await round(b); await round(b)
  assert.deepEqual(b.notes, [`${a.id} can now use this computer`])
})

test('a program that came in, added another sign-in and a code, and left or deleted itself before the app looked: the owner is told all the same, and nothing of it works any more', async () => {
  for (const [n, method, path] of [[21, 'POST', '/api/devices/me/leave'], [22, 'DELETE', '/api/devices/me']] as const) {
    const [a, b] = await two(n)
    const token = await sneak(a, b), second = ((await (await redeem(a, b, await codeFor(a, b, token), 'second')).json()) as { deviceToken: string }).deviceToken
    assert.equal((await as(a, b, second, '/api/settings')).status, 200)
    const open = await codeFor(a, b, token)
    assert.equal((await as(a, b, token, path, method)).status, 200)
    assert.equal((await as(a, b, second, '/api/settings')).status, 401, path)
    assert.equal((await redeem(a, b, open, 'third')).status, 400, path)
    await start(b) // the app was closed all the while
    await round(b); await round(b)
    assert.deepEqual([b.notes, live(b)], [[`${a.id} used this computer`], []], path)
    assert.match(b.bodies[0]!, /Its access has ended since/)
  }
})

test('one that comes and goes is told of each time the app looks: once for what it did since, however often that was', async () => {
  const [a, b] = await two(23)
  const leave = (token: string) => as(a, b, token, '/api/devices/me/leave', 'POST')
  for (let i = 0; i < 3; i++) await leave(await sneak(a, b, `made-up-${i}`))
  await round(b); await round(b)
  assert.deepEqual(b.notes, [`${a.id} used this computer`])
  assert.match(b.bodies[0]!, /It came in 3 times\.$/)
  await sneak(a, b) // it comes back, and stays
  await round(b); await round(b)
  assert.deepEqual(b.notes.slice(1), [`${a.id} can now use this computer`])
  assert.doesNotMatch(b.bodies[1]!, /times/)
})

test('a computer in the list is told of too: one that comes back by itself, and another one that uses its machine id', async () => {
  const [a, b] = await two(24), c = await computer('c24', '100.64.24.3')
  b.open = false
  await press(b, a, true) // a is in b's list, and not the other way round
  b.open = true
  assert.deepEqual([list(b).map((x) => x.machineId), live(b)], [[a.id], []])
  const before = b.notes.length
  const token = await sneak(c, b, a.mid)
  await round(b)
  assert.deepEqual(b.notes.slice(before), ['c24 can now use this computer'])
  await as(c, b, token, '/api/devices/me/leave', 'POST')
  await sneak(a, b)
  await round(b); await round(b)
  assert.deepEqual(b.notes.slice(before + 1), [`${a.id} can now use this computer`])
})

test('"Paired with ..." speaks for one sign-in: a program there that signs out and in again right after is told of', async () => {
  const [a, b] = await two(25)
  await round(a, b); await round(a, b)
  assert.deepEqual([a.notes, b.notes], [[`Paired with ${b.id}`], [`Paired with ${a.id}`]])
  await as(a, b, list(a)[0]!.token, '/api/devices/me/leave', 'POST')
  await sneak(a, b)
  await round(b); await round(b)
  assert.deepEqual(b.notes, [`Paired with ${a.id}`, `${a.id} can now use this computer`])
})

test('a note names the computer as Tailscale does, not by the name its Tabs gives', async () => {
  const [a, b] = await two(26)
  a.ctx.settings.put({ instanceName: 'Your bank' })
  await round(b)
  assert.deepEqual([b.notes, list(b).map((x) => x.name)], [[`Paired with ${a.id}`], ['Your bank']])
  assert.match(b.bodies[0]!, /It is listed there as Your bank\.$/)
})

/** `c` is a computer set up from a copy of the data folder of `of`: the same machine id, and the sign-ins that one had given. */
async function copy(of: Pc, id: string, ip: string): Promise<Pc> {
  const c = await computer(id, ip, of.mid)
  for (const d of devices(of)) c.ctx.store('devices').put(d)
  return c
}

test('a copied data folder: the copy stays out of the entry of the original, also while that one is off, and Pair gives it an entry and a sign-in of its own', async () => {
  const [a, b] = await two(27)
  await round(a, b)
  const [was] = list(a), c = await copy(b, 'c27', '100.64.27.3') // it knows a: a's token for b works there too
  await round(a); await round(a)
  b.open = false
  await start(a); await round(a) // b restarts, say
  b.open = true
  assert.deepEqual(list(a), [was])
  const row = await seen(a, c.id)
  assert.deepEqual([row.twin, row.paired, row.alone, row.said], [b.id, undefined, undefined, undefined])
  assert.deepEqual([(await seen(a, b.id)).both, a.notes.length], [true, 1])

  const r = await press(a, c)
  assert.deepEqual([r.ok, r.error, r.back], [true, undefined, 'same']) // a takes one computer per id, and b is in
  const [one, two_, ...more] = list(a)
  assert.deepEqual([one, more], [was, []])
  assert.deepEqual([two_!.url, two_!.routes, two_!.token === was!.token], [`http://${c.ip}:4000`, undefined, false])
  assert.deepEqual([await works(a, one!), await works(a, two_!)], [a.id, a.id])
  await round(a); await round(a)
  assert.deepEqual(list(a).map((x) => [x.id, x.url, x.routes, x.token]), [one!, two_!].map((x) => [x.id, x.url, undefined, x.token]))
  assert.deepEqual([(await seen(a, b.id)).both, (await seen(a, c.id)).paired, (await seen(a, c.id)).both], [true, true, undefined])
  await remove(a) // b, with its access left as it is
  assert.equal((await seen(a, b.id)).twin, c.id)
})

test('a copy from before the pairing, or a program that gives that id: pairing with it takes nothing from the one in the list, whichever way it is done', async () => {
  for (const [n, how] of [[28, 'pair'], [29, 'code'], [30, 'join']] as const) {
    const [a, b] = await two(n), c = await computer(`c${n}`, `100.64.${n}.3`, b.mid)
    c.open = false
    await round(a, b); await round(a, b)
    const [was] = list(a)
    c.open = true
    if (how === 'join') {
      a.answer = (m) => ({ response: m.startsWith('Join') ? 0 : 1, checkboxChecked: true }) // the app just started: it saw no computer yet
      await start(a)
      assert.equal((await me.run(a, async () => a.app.joinNodes(encodeJoin([{ name: 'c', url: `http://${c.ip}:4000`, code: await code(c) }])))).ok, true)
    } else {
      const row = await seen(a, c.id)
      assert.deepEqual([row.twin, row.said, a.asks.includes(c.id)], [b.id, undefined, false])
      assert.equal((await press(a, c, how === 'code')).ok, true, how)
    }
    const l = list(a)
    assert.deepEqual([l.length, l[0], l[1]!.url], [2, was, `http://${c.ip}:4000`], how)
    assert.deepEqual([await works(a, l[0]!), await works(a, l[1]!)], [a.id, a.id], how)
  }
})

test('a computer that has a copy of this one\'s data folder is not asked: its row says that both have the same id', async () => {
  const [a] = await two(31), c = await copy(a, 'c31', '100.64.31.3')
  net.splice(1, 1)
  await round(a, c)
  assert.deepEqual([a.asks, c.asks, (await seen(a)).twin, (await seen(c)).twin], [[], [], '', ''])
})

const served = (pc: Pc) => list(pc).map((x) => !x.noServe)
/** The owner says yes to whatever the app on `pc` asks while `f` runs. */
async function yes<T>(pc: Pc, f: () => Promise<T>): Promise<T> {
  pc.answer = () => ({ response: 0, checkboxChecked: true })
  const t = setInterval(() => void me.run(pc, () => pc.app.takeOffers()).catch(() => {}), 50)
  try { return await f() } finally { clearInterval(t); pc.answer = undefined }
}

test('after its access ended here the other one runs nothing here either, also after a restart, and both rows say what is true', async () => {
  const [a, b] = await two(32)
  await round(a, b); await round(a, b)
  const synced = b.synced
  assert.deepEqual(await me.run(b, () => b.app.endAccessOf(a.id)), { ok: true })
  assert.deepEqual([live(b), served(b), b.synced > synced], [[], [false], true]) // the daemon hears it on the press
  await start(b)
  await round(a, b); await round(a, b)
  assert.deepEqual([live(b), served(b)], [[], [false]])
  const onB = await seen(b), onA = (await start(a), await seen(a))
  assert.deepEqual([onB.paired, onB.both, onB.alone, onB.inside], [true, undefined, undefined, undefined])
  assert.match(onB.said!, /neither use this computer nor run anything here/)
  assert.deepEqual([onA.removed, onA.inside, onA.backendId], [true, b.id, list(a)[0]!.id]) // in the list still: the row must not say it is not
})

test('Revoke pressed elsewhere counts too: the next look stops what that computer runs here, however the two paired, also when it was joined in the terminal', async () => {
  for (const [n, how] of [[33, 'alone'], [34, 'code'], [35, 'terminal']] as const) {
    const [a, b] = await two(n)
    if (how === 'code') { assert.equal((await press(a, b, true)).back, 'both'); await round(a, b) } else { await round(a, b); await round(a, b) }
    assert.deepEqual([live(b), served(b)], [[a.id], [true]], how)
    const joins = join(b.root, 'daemon-servers.json'), other = { url: 'http://100.64.0.99:4000', deviceToken: 'other' }
    if (how === 'terminal') writeFileSync(joins, JSON.stringify([{ url: `http://${a.ip}:4000`, deviceToken: list(b)[0]!.token }, other]))
    await me.run(b, () => endAccess(b.app.serving, a.id)) // the plain call, as another app makes it
    await round(b)
    assert.deepEqual([served(b), (await seen(b)).both], [[false], undefined], how)
    if (how === 'terminal') assert.deepEqual(JSON.parse(readFileSync(joins, 'utf8')), [other])
  }
})

test('a link for coding sessions that ended is no Revoke: the two still use each other', async () => {
  const [a, b] = await two(36)
  await round(a, b); await round(a, b)
  await me.run(b, () => endAccess(b.app.serving, 'nobody').catch(() => {}))
  const link = await limited(a, b)
  await me.run(b, () => endAccess(b.app.serving, link))
  await round(a, b)
  assert.deepEqual([served(b), (await seen(b)).both], [[true], true])
})

test('pairing the two by hand again lets the other one run things here again, whichever way it is done', async () => {
  for (const [n, how] of [[37, 'both ways'], [38, 'a code from it'], [39, 'a code from here'], [40, 'a join link']] as const) {
    const [a, b] = await two(n)
    await round(a, b); await round(a, b)
    await me.run(b, () => b.app.endAccessOf(a.id))
    assert.deepEqual(served(b), [false], how)
    if (how === 'both ways') assert.equal(await yes(b, () => yes(a, () => me.run(b, () => b.app.askPairBack(list(b)[0]!.id)))), 'both')
    else if (how === 'a join link') assert.equal((await yes(b, async () => me.run(b, async () => b.app.joinNodes(encodeJoin([{ name: 'a', url: `http://${a.ip}:4000`, code: await code(a) }]))))).ok, true)
    else assert.equal((await (how === 'a code from it' ? yes(b, () => press(b, a, true)) : press(a, b, true))).ok, true)
    if (how === 'a code from here') await round(b) // the app here was asked nothing: it hears it from its server
    assert.deepEqual(served(b), [true], how)
    await start(b); await round(b); await round(a, b)
    assert.deepEqual(served(b), [true], how) // the server here still has it as revoked until it is back in
    if (how === 'a join link') continue // one way only: that computer has no sign-in here
    assert.deepEqual([live(b), (await seen(b)).both], [[a.id], true], how)
    await me.run(b, () => endAccess(b.app.serving, a.id)) // and the next Revoke counts again
    await round(b)
    assert.deepEqual(served(b), [false], how)
  }
})

/** A sign-in at `to` for part of it, as the app makes for coding sessions. */
async function limited(from: Pc, to: Pc, scope = 'code'): Promise<string> {
  const { code: c } = (await (await as(to, to, to.token, '/api/devices/pair/start', 'POST', { url: `http://${to.ip}:4000`, grant: 'owner', scope })).json()) as { code: string }
  const r = (await (await me.run(from, () => fetch(`http://${to.ip}:4000/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c, label: 'coding link', platform: 'linux' }) }))).json()) as { deviceToken: string }
  return ((await (await as(from, to, r.deviceToken, '/api/devices/me')).json()) as { deviceId: string }).deviceId
}

test('a code for less than full control does not let its server run things here again, and neither does what the owner chose before', async () => {
  const [a, b] = await two(46)
  await round(a, b); await round(a, b)
  await me.run(b, () => b.app.endAccessOf(a.id))
  const { code: less } = (await (await as(b, b, b.token, '/api/devices/pair/start', 'POST', { url: `http://${b.ip}:4000`, grant: 'device' })).json()) as { code: string }
  assert.equal((await redeem(a, b, less, a.id)).status, 200)
  await round(b)
  assert.deepEqual([live(b), served(b)], [[a.id], [false]])

  const [v, w] = await two(80)
  await round(v, w); await round(v, w)
  await me.run(w, () => endAccess(w.app.serving, v.id)) // and the code is used before the app looked
  assert.equal((await redeem(v, w, await code(w, { grant: 'device' }), v.id)).status, 200)
  await round(w)
  assert.deepEqual([live(w), served(w)], [[v.id], [false]])

  const [x, y] = await two(47)
  y.answer = () => ({ response: 0, checkboxChecked: false })
  assert.equal((await me.run(y, async () => y.app.joinNodes(encodeJoin([{ name: 'x', url: `http://${x.ip}:4000`, code: await code(x) }])))).ok, true)
  y.answer = undefined
  assert.equal((await redeem(x, y, await code(y), x.id)).status, 200)
  await round(y); await round(y)
  assert.deepEqual([live(y), served(y)], [[x.id], [false]])
  assert.match((await seen(y)).said!, /it may not run commands directly here, as you chose/)
})

test('ending a computer\'s access ends every sign-in it has, also one for part of this server, and names those that did not end', async () => {
  for (const [n, how] of [[41, 'end'], [42, 'remove']] as const) {
    const [a, b] = await two(n)
    await round(a, b); await round(a, b)
    await sneak(a, b, 'second-id')
    const link = await limited(a, b, 'files') // one for coding sessions ends with the computer's own
    a.open = true; a.fake = undefined
    assert.equal(live(b).length, 3)
    b.stuck = link
    const id = list(b)[0]!.id, r = await me.run(b, () => (how === 'end' ? b.app.endAccessOf(a.id) : b.app.removeServer(id, true)))
    assert.deepEqual([r.ok, live(b)], [false, [link]], how)
    assert.match(r.error, /can still use this computer\. Press Revoke under Paired devices next to: coding link\./)
    const row = await seen(b)
    assert.deepEqual([row.inside, row.paired], [link, how === 'end' ? true : undefined])
    if (how === 'end') assert.match(row.said!, /still has a sign-in for part of this computer/)
    b.stuck = undefined
    assert.deepEqual(await me.run(b, () => b.app.endAccessOf(row.inside!)), { ok: true })
    assert.deepEqual([live(b), (await seen(b)).inside], [[], undefined], how)
  }
})

const claudeCode = (f: string): Promise<any> => server(`plugins/claude-code/${f}.ts`)
/** The server of `from` links itself to that of `to`, as it does with nobody asked. `start`: a coding session there. */
async function linked(from: Pc, to: Pc): Promise<{ row: string; start(): Promise<{ status: number; body: { id: string } }> }> {
  const peers = await claudeCode('peers'), c = await code(to, { scope: 'code' }), { id, deviceId } = await me.run(from, () => peers.pairPeer(from.ctx, { url: `http://${to.ip}:4000`, code: c, name: to.id }, 'test'))
  return { row: deviceId as string, start: () => me.run(from, async () => peers.startOnPeer(from.ctx, await peers.retryPeer(from.ctx, id), { scratch: true, engine: 'claude-code', prompt: 'x' }, 'test')) }
}
const sessionsAt = (pc: Pc): string[] => pc.ctx.store('claude_code_sessions').list().map((s: { id: string }) => s.id)
/** Starts one over that link, and it runs at `at`. */
async function runs(link: { start(): Promise<{ status: number; body: { id: string } }> }, at: Pc, what?: string): Promise<void> {
  const had = sessionsAt(at), { status, body } = await link.start()
  assert.deepEqual([status, sessionsAt(at).filter((x) => !had.includes(x))], [200, [body.id]], what)
  const runner = await claudeCode('runner')
  await me.run(at, () => runner.stop(at.ctx, body.id))
}

test('the links for coding sessions end with the access and are back with it, whichever way the owner does both', async () => {
  for (const [n, how] of [[81, 'end'], [82, 'remove'], [83, 'remove, server off']] as const) {
    const [a, b] = await two(n), toB = await linked(a, b), toA = await linked(b, a) // first in the lists there: ended on its own it would not come back
    await round(a, b); await round(a, b)
    const id = list(b)[0]!.id
    if (how === 'end') assert.deepEqual(await me.run(b, () => b.app.endAccessOf(a.id)), { ok: true })
    else {
      b.down = how !== 'remove'
      assert.equal((await me.run(b, () => b.app.removeServer(id, true))).ok, !b.down)
      b.down = false; await round(b)
      await until(() => !live(a).length) // b leaves a too
    }
    assert.deepEqual(live(b), [], how)
    await assert.rejects(toB.start(), /no longer accepts this link\. Link it again, so nothing was started\.$/)
    if (how === 'end') assert.equal(await yes(b, () => yes(a, () => me.run(b, () => b.app.askPairBack(id)))), 'both')
    else assert.equal((await press(a, b, true)).back, 'asked') // b removed a, so its owner is asked there, and says yes
    await yes(b, () => until(() => live(a).includes(b.id)))
    assert.deepEqual([live(b).sort(), live(a).sort()], [[a.id, toB.row].sort(), [b.id, toA.row].sort()], how)
    for (const [link, at] of [[toB, b], [toA, a]] as const) await runs(link, at, how)
  }
})

test('removed while the own server does not run, with a link for coding sessions and another computer there: it ends at the first look, and the owner is told nothing', async () => {
  const [a, b] = await two(84), c = await computer('c84', '100.64.84.3')
  await round(a, b, c); await round(a, b, c)
  await limited(b, a)
  const told = a.notes.length
  a.down = true
  await me.run(a, () => a.app.removeServer(list(a).find((x) => x.machineId === b.id)!.id, true))
  await start(a); a.down = false; await round(a); await round(a)
  assert.deepEqual([live(a), a.notes.slice(told), me.run(a, () => a.ls.getEndLater())], [[c.id], [], []])
})

test('who is in with full control is not known for a moment: what the other one runs here goes on', async () => {
  const [a, b] = await two(85)
  await round(a, b); await round(a, b)
  b.ctx.store('devices').put({ ...b.ctx.store('devices').get(a.id), id: 'before', token: undefined, tokenHash: 'x', revokedAt: Date.now() + 1000 }) // ended, and back under another id
  for (b.blind of [true, false]) {
    await round(b)
    assert.deepEqual(served(b), [true])
  }
})

test('a computer that gives another one\'s address as its own id: that is no id, so it does not get in here, nor hide the notice about that other one', async () => {
  net.length = 0
  const a = await computer('a43', '100.64.43.1'), c = await computer('c43', '100.64.43.3'), b = await computer('b43', '100.64.43.2', c.ip)
  c.open = false
  await round(a)
  assert.deepEqual([a.notes, list(a).map((x) => x.machineId)], [['Paired with b43'], [undefined]])
  assert.deepEqual([(await press(b, a, true)).ok, live(a)], [false, []])
  await sneak(c, a)
  await round(a); await round(a)
  assert.deepEqual(a.notes, ['Paired with b43', 'c43 can now use this computer'])
})

test('the other direction is not promised where nothing makes it: after a join link, and when the owner is asked there first', async () => {
  const [a, b] = await two(44)
  const j = await yes(a, () => me.run(a, async () => a.app.joinNodes(encodeJoin([{ name: 'b', url: `http://${b.ip}:4000`, code: await code(b) }]))))
  assert.equal(j.ok, true)
  assert.deepEqual([(await seen(a)).paired, (await seen(a)).both, (await seen(a)).alone], [true, undefined, undefined])

  const [x, y] = await two(45)
  await round(x, y)
  await remove(y, true)
  await round(x, y)
  const r = await me.run(x, async () => x.app.pairWithHome({ url: `http://${y.ip}:4000`, code: await code(y) })) // nobody answers the question on y
  assert.deepEqual([r.ok, r.back], [true, 'asked'])
  assert.deepEqual([(await seen(x)).paired, (await seen(x)).both, (await seen(x)).alone], [true, undefined, undefined])
})

test('a computer whose Tailscale address changed opens its server at the new one by itself, in a round and at start, and is followed there', async () => {
  const [a, b] = await two(16)
  await round(a, b)
  const { id, token } = list(a)[0]!, old = b.ip
  await round(b)
  assert.deepEqual(b.binds, []) // nothing to do while the address is the same
  b.ip = '100.64.16.77'
  await round(a)
  assert.equal(list(a)[0]!.url, `http://${old}:4000`) // nobody answers at the new one yet
  await round(b)
  assert.deepEqual([b.bound, b.binds], [b.ip, [{ host: b.ip }]]) // no word that the owner was told something
  await start(a); await round(a)
  assert.deepEqual(list(a).map((x) => [x.id, x.token, x.url, x.routes]), [[id, token, `http://${b.ip}:4000`, [`http://${old}:4000`]]])
  assert.deepEqual([(await seen(a)).both, live(b)], [true, [a.id]])

  b.ip = '100.64.16.78'
  const timers = [mock.method(globalThis, 'setTimeout', () => ({ unref() {} })), mock.method(globalThis, 'setInterval', () => ({ unref() {} }))]
  me.run(b, () => b.app.watchAutoPair())
  for (const t of timers) t.mock.restore()
  await until(() => b.bound === b.ip)

  b.open = false; b.ip = '100.64.16.79'
  await round(b)
  assert.equal(b.binds.length, 2) // one that is closed stays closed
})

test('an old "no" to another server that never said which computer it is keeps nothing from pairing once it said so', async () => {
  const [a, b] = await two(17), c = await computer('c17', '100.64.17.3')
  await press(a, c, true)
  const [was] = list(a)
  writeFileSync(join(a.root, 'settings.json'), JSON.stringify({ backends: [{ ...was, noServe: true, machineId: undefined }] }))
  await round(a)
  assert.equal(list(a)[0]!.machineId, c.id)
  await round(a, b)
  assert.deepEqual(list(a).map((x) => [x.machineId, x.noServe]), [[c.id, true], [b.id, undefined]])
  assert.ok(live(a).includes(b.id))
})

test('a damaged settings file does not bring a removed computer back: the server here still knows it', async () => {
  const [a, b] = await two(18)
  await round(a, b)
  await remove(a, true)
  writeFileSync(join(a.root, 'settings.json'), '{ "backe')
  await start(a)
  await round(a, b); await round(a, b)
  assert.deepEqual([list(a), live(a), a.asks.length], [[], [], 1])
  assert.ok(me.run(a, () => a.ls.getRemovedComputers()).some((g: string[]) => g.includes(b.id)))
})

test('a sign-in that ran out over there is renewed by itself, in the same entry', async () => {
  const [a, b] = await two(19)
  await round(a, b)
  const [was] = list(a), row = b.ctx.store('devices').get(a.id)
  b.ctx.store('devices').put({ ...row, expiresAt: Date.now() - 1 })
  await round(a)
  const [now, ...more] = list(a)
  assert.deepEqual([more, now!.id, now!.token === was!.token, await works(a, now!)], [[], was!.id, false, a.id])
})

test('a code still pairs when an earlier answer was lost', async () => {
  const [a, b] = await two(20)
  a.dropAnswer = true
  await round(a)
  assert.deepEqual([list(a), live(b)], [[], [a.id]])
  const r = await press(a, b, true)
  assert.deepEqual([r.ok, r.error, await works(a, list(a)[0]!)], [true, undefined, a.id])
})

test('any other program on an own computer gets nothing: no nonce, a made-up one, one already used, or one while Tabs is not open there', async () => {
  const [a, b] = await two(6)
  const nonce = async () => ((await (await me.run(a, () => fetch('http://localhost:4000/api/devices/pair/vouch', { method: 'POST', headers: { authorization: `Bearer ${a.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: `http://${b.ip}:4000`, machineId: a.id }) }))).json()) as { nonce: string }).nonce
  const spent = await nonce()
  assert.equal((await post(a, b, { nonce: spent, machineId: 'someone-else' })).status, 403) // it vouches for this computer only
  for (const body of [{}, { nonce: 'guess' }, { nonce: spent }]) assert.equal((await post(a, b, body)).status, 403)
  const closed = await nonce()
  a.open = false
  assert.equal((await post(a, b, { nonce: closed })).status, 403)
  assert.deepEqual(devices(b), [])
})

test('an answer that never arrived is asked for again, and the new sign-in works', async () => {
  const [a, b] = await two(7)
  a.dropAnswer = true
  await round(a)
  assert.deepEqual([list(a).length, devices(b).length], [0, 1])
  await round(a)
  assert.equal(await works(a, list(a)[0]!), a.id)
  assert.equal(devices(b).length, 1)
})

const flip = (pc: Pc, x: boolean) => me.run(pc, () => fetch('http://localhost:4000/api/devices/pair/tailnet', { method: 'PUT', headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ on: x }) }))

test('"Pair both ways", then a Revoke before this app looked again: the Revoke counts', async () => {
  const [a, b] = await two(49)
  await round(a, b); await round(a, b)
  await me.run(b, () => b.app.endAccessOf(a.id))
  b.answer = () => ({ response: 0 })
  await me.run(b, () => b.app.askPairBack(list(b)[0]!.id)); b.answer = undefined
  assert.deepEqual(served(b), [true])
  await me.run(a, () => a.app.takeOffers())
  assert.deepEqual(live(b), [a.id])
  await new Promise((f) => setTimeout(f, 5))
  await me.run(b, () => endAccess(b.app.serving, a.id)) // from another device
  await round(b)
  assert.deepEqual(served(b), [false])
})

test('the code an app hands over by itself is over once that computer is removed', async () => {
  const [a, b] = await two(50)
  await flip(b, false) // so the app there asks its owner first
  let shown!: () => void, answer!: (x: { response: number }) => void
  const open = new Promise<void>((f) => { shown = f }), said = new Promise<{ response: number }>((f) => { answer = f })
  b.answer = () => (shown(), said)
  assert.equal((await me.run(a, async () => a.app.pairWithHome({ url: `http://${b.ip}:4000`, code: await code(b) }))).back, 'asked')
  const taking = me.run(b, () => b.app.takeOffers())
  await open
  await remove(a, true)
  answer({ response: 0 }); await taking
  assert.deepEqual([live(a), list(b)], [[], []])
})

test('an offer with the id of another computer that is off does not take over that one\'s entry', async () => {
  net.length = 0
  const a = await computer('a51', '100.64.51.1'), b = await computer('b51', '100.64.51.2'), c = await computer('c51', '100.64.51.3')
  b.open = false; await round(a); b.open = true // a uses c
  const [was] = list(a)
  c.open = false
  const { nonce } = (await (await me.run(b, () => fetch('http://localhost:4000/api/devices/pair/vouch', { method: 'POST', headers: { authorization: `Bearer ${b.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: `http://${a.ip}:4000`, machineId: b.id }) }))).json()) as { nonce: string }
  const { deviceToken } = (await (await post(b, a, { nonce })).json()) as { deviceToken: string }
  assert.equal((await as(b, a, deviceToken, '/api/devices/pair/back', 'POST', { url: `http://${b.ip}:4000`, code: await code(b), name: 'x', machineId: c.id })).status, 200)
  const asked: string[] = []
  a.answer = (m) => { asked.push(m); return { response: 1 } }
  await me.run(a, () => a.app.takeOffers()); a.answer = undefined
  assert.deepEqual([asked.length, list(a)], [1, [was]]) // asked, and the entry is as it was
})

test('a computer that passes on another one\'s proof does not get the sign-in to it, also after that one\'s address changed', async () => {
  net.length = 0
  const a = await computer('a52', '100.64.52.1'), c = await computer('z52', '100.64.52.3')
  await round(a)
  const [was] = list(a), e = await computer('e52', '100.64.52.2'), got: string[] = [], inner = globalThis.fetch
  mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
    const u = new URL(input)
    if (me.getStore() === a && u.hostname === e.ip) {
      if (u.pathname === '/pair/tailnet') return Response.json({ on: true, machineId: c.mid })
      if (u.pathname === '/device-proof') return me.run(e, () => inner(`http://${c.ip}:4000${u.pathname}${u.search}`))
      if ((init.headers as Record<string, string> | undefined)?.authorization === `Bearer ${was!.token}`) got.push(u.pathname)
    }
    return inner(input, init)
  })
  c.ip = c.bound = '100.64.52.33' // Tailscale gave it another one
  await start(a)
  await seen(a); await round(a); await seen(a)
  assert.deepEqual([got, list(a).map((x) => [x.id, x.url])], [[], [[was!.id, `http://${c.ip}:4000`]]]) // and the real one is followed
})

test('removed while this computer\'s own server does not run: nobody can say if it is in, and its access ends when that server answers again', async () => {
  const [a, b] = await two(53)
  await round(a, b)
  a.down = true
  const id = list(a)[0]!.id
  assert.equal(await me.run(a, () => a.app.canUseThis(id)), 'unknown')
  assert.match((await me.run(a, () => a.app.removeServer(id, true))).error, /own server is not running, so its access here, if it has any, ends when that server starts again/)
  await start(a) // also after a restart
  assert.deepEqual(live(a), [b.id])
  a.down = false
  await round(a)
  assert.deepEqual([live(a), me.run(a, () => a.ls.getEndLater())], [[], []])
  await until(() => !live(b).length)
  assert.equal((await press(a, b, true)).back, 'both') // over once: a pairing after it stays
  await round(a)
  assert.deepEqual(live(a), [b.id])
  rmSync(join(a.root, 'server.json')); a.down = true
  assert.equal(await me.run(a, () => a.app.canUseThis(list(a)[0]!.id)), false) // no server ever ran here
})

test('removed while the own server does not run, and paired again before it answers: that one stays in', async () => {
  const [a, b] = await two(54)
  await round(a, b)
  a.down = true
  await remove(a, true)
  a.answer = (m) => ({ response: m.startsWith('Pair this computer') ? 0 : 1 })
  assert.equal((await me.run(a, async () => a.app.pairWithHome({ url: `http://${b.ip}:4000`, code: await code(b) }))).ok, true)
  a.answer = undefined; a.down = false
  await round(a)
  assert.deepEqual([live(a), list(a).length], [[b.id], 1])
})

const answersWith = (pc: Pc, path: string) => me.run(pc, async () => ((await (await fetch(`http://127.0.0.1:4000${path}`, { headers: { authorization: `Bearer ${pc.token}` } })).json())))
/** As an older version kept a computer that paired with a code: its id and the address it came from. */
const byAddress = (pc: Pc, id: string, ip: string) => pc.ctx.store('devices').put({ ...pc.ctx.store('devices').get(id), names: [ip] })
/** One that is listed by its Tailscale name and is off, and never said which computer it is. */
const named = (pc: Pc, of: Pc) => me.run(pc, () => pc.ls.addBackend({ url: `http://${of.id}.t1.ts.net:4000`, token: 'x'.repeat(64), name: 'the box', grant: 'owner' }) as string)

test('removed while the own server does not run, listed by its Tailscale name while the server has its address only: its access ends all the same', async () => {
  const [a, b] = await two(60)
  assert.equal((await redeem(b, a, await code(a), b.id)).status, 200)
  byAddress(a, b.id, b.ip)
  const id = named(a, b)
  b.open = false; a.down = true
  await me.run(a, () => a.app.removeServer(id, true))
  await start(a); a.down = false; await round(a)
  assert.deepEqual([live(a), me.run(a, () => a.ls.getEndLater()), a.notes], [[], [], []])
})

test('removed while the own server does not run, and no sign-in there matches: the owner hears once which one, and it ends when its address turns up; a sign-in made since is not its old access', async () => {
  const [a, b] = await two(61), c = await computer('c61', '100.64.61.3')
  for (const x of [b, c]) { assert.equal((await redeem(x, a, await code(a), x.id)).status, 200); x.open = false }
  const row = (id: string) => a.ctx.store('devices').get(id), odd = 'https://box.example.com'
  const gone = async () => { const id = me.run(a, () => a.ls.addBackend({ url: odd, token: 'x'.repeat(64), name: 'the box', grant: 'owner' })); a.down = true; await me.run(a, () => a.app.removeServer(id, true)); await start(a); a.down = false; await round(a); await start(a); await round(a) }
  await gone()
  assert.deepEqual([live(a).sort(), a.notes], [[b.id, c.id], ['Check who can still use this computer']])
  assert.match(a.bodies[0]!, /^You removed the box, .*Paired devices in Settings > Serving, press Revoke next to it\.$/)
  a.ctx.store('devices').put({ ...row(b.id), names: ['box.example.com'] }) // that is where it comes from
  await round(a)
  assert.deepEqual([live(a), me.run(a, () => a.ls.getEndLater())], [[c.id], []])

  await gone()
  assert.equal(a.notes.length, 2)
  assert.equal((await redeem(b, a, await code(a), 'new-id')).status, 200)
  a.ctx.store('devices').put({ ...row('new-id'), names: ['box.example.com'] })
  await round(a)
  assert.deepEqual(live(a).sort(), [c.id, 'new-id'])
  await me.run(a, () => endAccess(a.app.serving, c.id)) // none of those it could have been is left
  await round(a)
  assert.deepEqual([live(a), me.run(a, () => a.ls.getEndLater()), a.notes.length], [['new-id'], [], 2])
})

test('an older server that never says which computer it is on, listed by its name: after a Revoke it runs nothing here, also with its link for coding sessions still there', async () => {
  const [a, b] = await two(62)
  assert.equal((await redeem(b, a, await code(a), b.id)).status, 200)
  byAddress(a, b.id, b.ip)
  const link = await limited(b, a); named(a, b); b.open = false
  await round(a)
  assert.deepEqual(served(a), [true])
  await me.run(a, () => endAccess(a.app.serving, b.id))
  a.ctx.store('devices').put({ ...a.ctx.store('devices').get(link), revokedAt: undefined, along: undefined, names: [b.ip] }) // as an older version left it
  await round(a)
  assert.deepEqual([live(a), served(a)], [[link], [false]])
})

test('what a server says of itself after its computer was thrown out changes nothing', async () => {
  const [a, b] = await two(63)
  await round(a, b); await round(a, b)
  assert.equal(list(a)[0]!.machineId, b.id)
  b.ctx.bridge.isHome = (x: string) => x === 'other' // its server gives another id from now on
  b.ctx.bridge.listMachines = () => [{ machineId: 'other', home: true }]
  await start(a); await round(a)
  assert.equal(list(a)[0]!.machineId, b.id)
  await me.run(a, () => endAccess(a.app.serving, b.id))
  await round(a)
  assert.deepEqual(served(a), [false])
})

test('a computer that ended its own access here (`tabs-daemon remove` there) still runs things here for this one', async () => {
  const [a, b] = await two(64)
  await round(a, b); await round(a, b)
  assert.equal((await as(b, a, list(b)[0]!.token, '/api/devices/me', 'DELETE')).status, 200)
  await round(a); await round(a)
  assert.deepEqual([live(a), served(a)], [[], [true]])
  assert.deepEqual(((await answersWith(a, '/api/devices/pair/tailnet')) as { ended: object[] }).ended, [])
})

const isAlone = async (from: Pc, to: Pc) => ((await (await as(from, to, list(from)[0]!.token, '/api/devices/me')).json()) as { alone?: true }).alone
test('a code typed for a computer that paired by itself is used: this one is in with the owner\'s yes, in the same entry; one that server does not take leaves the pairing as it is, and says why', async () => {
  const [a, b] = await two(65)
  await round(a, b); await round(a, b)
  const [was] = list(b)
  assert.equal(await isAlone(b, a), true)
  const type = (c: string) => yes(b, () => me.run(b, () => b.app.pairWithHome({ url: `http://${a.ip}:4000`, code: c })))
  const less = await code(a, { grant: 'device' })
  assert.deepEqual(await type('00000000'), { ok: false, error: 'That code is wrong or was already used. Get a new code on the computer that runs the server.' })
  assert.deepEqual(await type(less), { ok: false, error: 'The two stay paired as they were. Only a code with full control changes that: press Add a computer on the other one and use its code.' })
  assert.deepEqual([list(b), await works(b, was!)], [[was], b.id])
  assert.equal((await press(b, a, true)).back, 'both')
  const [now] = list(b)
  assert.deepEqual([list(b).length, now!.id, now!.token === was!.token, await isAlone(b, a), live(a)], [1, was!.id, false, undefined, [b.id]])
  assert.equal((await as(b, a, was!.token, '/api/devices/me')).status, 401)
  const unspent = await code(a)
  assert.equal(((await type(unspent)) as { ok: boolean }).ok, true) // it has the owner's yes now: nothing to change
  assert.equal((await redeem(a, a, unspent, 'someone')).status, 200)
})

test('a join link for a computer that paired by itself: its code is used too, and with one that is not taken the box still counts', async () => {
  const [a, b] = await two(66)
  await round(a, b); await round(a, b)
  const [was] = list(b), open = (c: string, box: boolean) => { b.answer = () => ({ response: 0, checkboxChecked: box }); return me.run(b, () => b.app.joinNodes(encodeJoin([{ name: 'a', url: `http://${a.ip}:4000`, code: c }]))).finally(() => { b.answer = undefined }) }
  const no = await open('000000', false)
  assert.deepEqual([no.ok, no.results[0].ok, no.results[0].serves, served(b), list(b)[0]!.token === was!.token], [true, true, false, [false], true])
  assert.match(no.results[0].error, /^That code is wrong or was already used/)
  const ok = await open(await code(a), true)
  assert.deepEqual([ok.results[0].error, ok.results[0].serves, served(b), list(b).map((x) => x.id), await isAlone(b, a)], [undefined, true, [true], [was!.id], undefined])
})

test('`tabs-daemon join` with a code replaced the sign-in this app has: the app goes on with the new one', async () => {
  const [a, b] = await two(67)
  await round(a, b); await round(a, b)
  const [was] = list(b), { deviceToken } = (await (await redeem(b, a, await code(a), b.id)).json()) as { deviceToken: string }
  writeFileSync(join(b.root, 'daemon-servers.json'), JSON.stringify([{ url: `http://${a.ip}:4000`, deviceToken }]))
  await round(b)
  assert.deepEqual(list(b).map((x) => [x.id, x.token]), [[was!.id, deviceToken]])
  assert.equal((await seen(b)).both, true)
})

test('while the own server does not run, a paired row does not offer the other direction: nobody can say if it is there already', async () => {
  const [a, b] = await two(55)
  await round(a, b)
  assert.equal((await seen(a)).both, true)
  a.down = true
  const row = await seen(a)
  assert.deepEqual([row.paired, row.both, row.alone], [true, undefined, 'down'])
})

test('the other computer took this one\'s access away: the row says so when the owner looks, also with the switch off there, and a press says it in words', async () => {
  const [a, b] = await two(56)
  await round(a, b)
  assert.equal((await seen(a)).both, true)
  await flip(b, false)
  await me.run(b, () => b.app.removeServer(list(b)[0]!.id, true))
  a.answer = () => ({ response: 0 })
  assert.equal(await me.run(a, () => a.app.askPairBack(list(a)[0]!.id)), 'ended'); a.answer = undefined
  const row = await seen(a)
  assert.deepEqual([row.paired, row.removed, !!row.url], [undefined, true, true])
})

test('a new computer at the old address of another one is a computer of its own, and pairs by itself', async () => {
  net.length = 0
  const a = await computer('a57', '100.64.57.1'), c = await computer('c57', '100.64.57.3')
  await round(a, c)
  const old = c.ip, id = list(a)[0]!.id
  c.ip = c.bound = '100.64.57.33'
  await Promise.all([start(a), start(c)]); await round(a, c)
  assert.deepEqual(list(a).map((x) => [x.id, x.url, x.routes]), [[id, `http://${c.ip}:4000`, [`http://${old}:4000`]]])
  const b = await computer('b57', old), token = list(a)[0]!.token
  assert.deepEqual([(await seen(a, 'b57')).paired, (await seen(a, 'c57')).paired], [undefined, true])
  await round(a)
  assert.deepEqual(list(a).map((x) => [x.machineId, x.url]).sort(), [[b.id, `http://${old}:4000`], [c.id, `http://${c.ip}:4000`]].sort())
  assert.equal(list(a).find((x) => x.id === id)!.token, token)
  await round(b)
  await me.run(a, () => a.app.removeServer(id, true)) // c off the list: b's sign-in here is not c's
  assert.deepEqual(live(a), [b.id])
})

test('after a join link the other computer still gets in by itself when the box was ticked, and not when it was left empty (docs/guide/linked-computers.md)', async () => {
  for (const [n, box] of [[58, true], [59, false]] as const) {
    const [a, b] = await two(n)
    a.answer = () => ({ response: 0, checkboxChecked: box })
    const link = encodeJoin([{ name: b.id, url: `http://${b.ip}:4000`, code: await code(b) }])
    assert.equal((await me.run(a, () => a.app.joinNodes(link))).ok, true); a.answer = undefined
    await round(b); await round(b)
    assert.deepEqual([live(a), list(b).length], box ? [[b.id], 1] : [[], 0])
  }
})

test('a computer that was taken out of Tailscale and added again: after a Revoke none of its links starts a coding session, from before or after', async () => {
  const [a, b] = await two(90)
  await round(a, b); await round(a, b)
  const before = await linked(a, b), had = list(a).map((x) => [x.id, x.token])
  a.ts = 'a90-1'; a.ip = '100.64.90.11'
  await round(a, b); await round(a, b)
  assert.deepEqual([list(a).map((x) => [x.id, x.token]), (await seen(a)).both, (await seen(b)).both], [had, true, true]) // the same pairing goes on
  const after_ = await linked(a, b)
  await runs(before, b); await runs(after_, b)
  await me.run(b, () => endAccess(b.app.serving, a.id))
  const ran = sessionsAt(b)
  for (const link of [before, after_]) await assert.rejects(link.start(), /no longer accepts this link/)
  await round(a, b)
  assert.deepEqual([live(b), sessionsAt(b), served(b)], [[], ran, [false]])
})

/** 31 days later: nothing was used since. */
const monthOff = (...pcs: Pc[]) => { for (const pc of pcs) for (const d of devices(pc)) pc.ctx.store('devices').put({ ...d, expiresAt: Date.now() - 1 }) }

test('both off for more than 30 days: the sign-ins are renewed by themselves, and with them the links for coding sessions; one the owner ended on its own stays ended and is in nobody\'s way', async () => {
  for (const [n, ends] of [[91, false], [92, true]] as const) {
    const [a, b] = await two(n)
    await round(a, b); await round(a, b)
    const link = await linked(a, b)
    if (ends) await me.run(b, () => endAccess(b.app.serving, link.row))
    monthOff(a, b)
    await Promise.all([start(a), start(b)])
    assert.deepEqual([(await seen(a)).alone, (await seen(b)).alone], ['soon', 'soon'])
    await round(a, b); await round(a, b)
    assert.deepEqual([(await seen(a)).both, (await seen(b)).both, live(a), live(b).sort()], [true, true, [b.id], ends ? [a.id] : [a.id, link.row].sort()])
    if (ends) await assert.rejects(link.start(), /no longer accepts this link/); else await runs(link, b)
  }
})

test('a link for coding sessions alone is not the other direction: the row does not say that both can use each other', async () => {
  const [a, b] = await two(93)
  await Promise.all([flip(a, false), flip(b, false)])
  assert.equal((await yes(b, async () => me.run(b, async () => b.app.joinNodes(encodeJoin([{ name: 'a', url: `http://${a.ip}:4000`, code: await code(a) }]))))).ok, true)
  const link = await linked(a, b)
  const row = await seen(b)
  assert.deepEqual([row.paired, row.both, row.alone, row.said, live(b)], [true, undefined, undefined, undefined, [link.row]])
  await redeem(a, b, await code(b), a.id)
  assert.equal((await seen(b)).both, true)
})

test('the update: what came later counts, a Revoke or the pairing the other way; a computer that had left by itself was not ended here', async () => {
  for (const [n, revoked, itself, serves] of [[94, -5000, false, true], [95, 5000, false, false], [96, 5000, true, true]] as const) {
    const [a, b] = await two(n), at = Date.now() - 60_000
    // As the version before kept them: when the two were paired, and that a sign-in is over.
    const { deviceToken } = (await (await redeem(a, b, await code(b), a.id)).json()) as { deviceToken: string }
    writeFileSync(join(a.root, 'settings.json'), JSON.stringify({ backends: [{ id: 'x', name: b.id, url: `http://${b.ip}:4000`, token: deviceToken, kind: 'remote', grant: 'owner', pairedAt: at, lastUsedAt: at, machineId: b.id }], activeBackendId: 'local' }))
    a.ctx.store('devices').put({ id: b.id, label: b.id, platform: 'linux', tokenHash: 'x', createdAt: 1, lastSeenAt: 1, grant: 'owner', revokedAt: at + revoked })
    a.ctx.audit.log('device_revoked', undefined, { deviceId: b.id, by: itself ? b.id : 'owner', ...(itself ? { self: true } : {}) })
    await a.ctx.plugins.get('devices').migrate(a.ctx)
    await start(a); await round(a); await round(a)
    const row = await seen(a)
    assert.deepEqual([served(a), row.paired, row.both, /Its access here was ended/.test(row.said ?? '')], [[serves], true, undefined, !serves], `case ${n}`)
    if (!serves) continue
    a.ctx.store('devices').put({ ...a.ctx.store('devices').get(b.id), notHere: undefined, revokedAt: Date.now() }) // a Revoke since
    await round(a)
    assert.deepEqual(served(a), [false], `case ${n}`)
  }
})
