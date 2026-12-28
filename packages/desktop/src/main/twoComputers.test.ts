import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import type { Backend, TailnetComputer } from '@tabs/protocol'
import { encodeJoin } from '@tabs/protocol/joinlink'
import { endAccess } from './localserving'

// The owner's computers pairing by themselves, end to end: a real server each, on its own port and data folder, and the app's real pairing code against them. Only Tailscale, native windows and the
// addresses are stand-ins: every computer is 100.64.0.x:4000 to the others and 127.0.0.1:4000 to itself. Needs --experimental-test-module-mocks.
interface Pc { id: string; /** The machine id in its data folder: a copy of that folder has the same. */ mid: string; ip: string; root: string; port: number; token: string; ctx: any; app: any; ls: any; notes: string[]; /** What each note said below its title. */ bodies: string[]; open: boolean; asks: string[]; dropAnswer?: boolean; lag?: boolean; starts: number
  /** Its answer to a question of the app; the default says yes to pairing by hand, and no to the rest. */
  answer?: (message: string) => { response: number; checkboxChecked?: boolean } | Promise<{ response: number; checkboxChecked?: boolean }>
  /** Tabs is closed there, and another program on its address vouches for this machine id. */
  fake?: string
  /** Its own server does not answer when access is to be ended. */
  stuck?: boolean
  /** Its own server does not answer when it is told what the owner was shown. */
  deaf?: boolean }
const me = new AsyncLocalStorage<Pc>(), on = () => me.getStore()!, here = (p: string) => new URL(p, import.meta.url).href
const net: Pc[] = [], closers: (() => void)[] = []
const server = (p: string): Promise<any> => import(here(`../../../server/src/${p}`)) // by URL: the server's types are not this package's

mock.module('electron', { defaultExport: {}, namedExports: { app: { on() {} }, BrowserWindow: { getFocusedWindow: () => null }, dialog: { showMessageBox: async (q: { message: string }) => on().answer?.(q.message) ?? { response: q.message.startsWith('Pair this computer') ? 0 : 1 } } } })
mock.module(here('./daemon.ts'), { namedExports: { machineId: () => on().mid, syncDaemonServers: async () => {} } })
mock.module(here('./server.ts'), { namedExports: { localToken: async () => on().token, checkedToken: async () => on().token, serverUrl: () => 'http://127.0.0.1:4000' } })
mock.module(here('./paths.ts'), { namedExports: { dataRoot: () => on().root, dataFile: (n: string) => join(on().root, n) } })
mock.module(here('./notify.ts'), { namedExports: { nativeNote: (n: { title: string; body: string }) => ({ show() { on().notes.push(n.title); on().bodies.push(n.body) } }) } })
mock.module(here('./workspaceMain.ts'), { namedExports: { switchBackend() {}, removeBackendAndSwitch: async (id: string, last: () => Promise<unknown>) => { const ok = on().ls.removeBackend(id); await last(); return { ok } } } })
const realTailscale = await import(here('./tailscale.ts?real'))
const status = () => ({ BackendState: 'Running', Self: { UserID: 7 }, Peer: Object.fromEntries(net.filter((p) => p !== on()).map((p) => [p.id, { ID: `n-${p.id}`, UserID: 7, OS: 'linux', Online: true, DNSName: `${p.id}.t1.ts.net.`, TailscaleIPs: [p.ip] }])) })
mock.module(here('./tailscale.ts'), { namedExports: { ...realTailscale, computers: (known: unknown, d: object) => realTailscale.computers(known, { ...d, cli: 'x', run: async () => JSON.stringify(status()) }), status: async () => ({}), ipOf: async () => undefined, tailscaleIp: async () => ({ installed: true, ip: on().ip }), reachable: async () => true } })

const wire = globalThis.fetch
mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
  const from = on(), u = new URL(input), own = u.hostname === '127.0.0.1' || u.hostname === 'localhost', to = own ? from : net.find((p) => p.ip === u.hostname)
  if (to?.fake && u.pathname === '/pair/vouch') return Response.json({ machineId: to.fake })
  if (own && from.stuck && init.method === 'DELETE') throw new TypeError('fetch failed')
  if (own && from.deaf && String(init.body).includes('"seen"')) throw new TypeError('fetch failed')
  if (u.port !== '4000' || !to || (!own && !to.open)) throw new TypeError('fetch failed')
  if (own && u.pathname === '/api/bind') return Response.json({ hosts: ['127.0.0.1', ...(from.open ? [from.ip] : [])], ...(from.open ? { tailnetIp: from.ip } : {}) })
  if (u.pathname === '/pair/tailnet' && init.method === 'POST') from.asks.push(to.id)
  const r = await wire(`http://127.0.0.1:${to.port}${u.pathname}${u.search}`, { ...init, headers: { ...(init.headers as Record<string, string>), 'x-test-from': own ? '127.0.0.1' : from.ip, 'x-test-host': u.host } })
  if (from.lag && u.pathname === '/pair/tailnet' && init.method === 'POST') { from.lag = false; await new Promise((f) => setTimeout(f, 200)) }
  if (from.dropAnswer && u.pathname === '/pair/tailnet' && init.method === 'POST') { from.dropAnswer = false; await r.body?.cancel(); throw new TypeError('terminated') }
  return r
})
after(() => { for (const c of closers) c(); mock.restoreAll() })

/** The app starting (again) on this computer: everything it only had in memory is gone. */
const start = (pc: Pc) => me.run(pc, async () => { pc.app = await import(here(`./pairing.ts?${pc.id}-${pc.starts++}`)) })
async function computer(id: string, ip: string, mid = id): Promise<Pc> {
  const [{ createApp }, { FakeClaude, makeCtx }, { ensureToken }, { tailnetSeam }, { serve }] = await Promise.all([server('http.ts'), server('testutil.ts'), server('config.ts'), server('plugins/devices/index.ts'), import(here('../../../server/node_modules/@hono/node-server/dist/index.mjs'))])
  tailnetSeam.callerAt = async (from: string) => { const p = net.find((x) => x.ip === from && x !== me.getStore()); return p ? { name: p.id, names: [`n-${p.id}`, `${p.id}.t1.ts.net`] } : 'other' }
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const pc: Pc = { id, mid, ip, root, port: 0, token: ensureToken(root), ctx, app: null, ls: await import('./local-settings'), notes: [], bodies: [], open: true, asks: [], starts: 0 }
  const app = createApp(ctx, pc.token)
  const s = serve({ port: 0, hostname: '127.0.0.1', fetch: (r: Request, env: object) => {
    const headers = new Headers(r.headers), from = headers.get('x-test-from') ?? 'none'
    headers.set('host', headers.get('x-test-host') ?? 'none')
    return me.run(pc, () => app.fetch(new Request(r.url, { method: r.method, headers, ...(r.body ? { body: r.body, duplex: 'half' } : {}) } as RequestInit), { ...env, incoming: { socket: { remoteAddress: from } } }))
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
const code = async (pc: Pc) => ((await (await me.run(pc, () => fetch('http://127.0.0.1:4000/api/devices/pair/start', { method: 'POST', headers: { authorization: `Bearer ${pc.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: `http://${pc.ip}:4000`, grant: 'owner' }) }))).json()) as { code: string }).code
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

test('after Revoke, both rows say what is true: here that the other one was not told to follow, there who removed whom', async () => {
  const [a, b] = await two(32)
  await round(a, b); await round(a, b)
  await me.run(b, () => endAccess(b.app.serving, a.id))
  const onB = await seen(b), onA = (await start(a), await seen(a))
  assert.deepEqual([onB.paired, onB.both, onB.alone], [true, undefined, undefined]) // it does not follow by itself
  assert.deepEqual([onA.removed, onA.inside, onA.backendId], [true, b.id, list(a)[0]!.id]) // in the list still: the row must not say it is not
})

test('one whose Tailscale address changed is followed, at the new address first', async () => {
  const [a, b] = await two(16)
  await round(a, b)
  const { id, token } = list(a)[0]!, old = b.ip
  b.ip = '100.64.16.77'
  await round(a, b)
  assert.deepEqual(list(a).map((x) => [x.id, x.token, x.url, x.routes]), [[id, token, `http://${b.ip}:4000`, [`http://${old}:4000`]]])
  assert.deepEqual([(await seen(a)).both, live(b)], [true, [a.id]])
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
