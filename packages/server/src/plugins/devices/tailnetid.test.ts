import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deviceProof } from '@tabs/protocol/proof'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { rows, sha, tailnetSeam } from './index.js'
import { callerAt, type Caller, type OwnComputer } from './tailnetid.js'

const IP = '100.64.0.9'
const who = (node: object = {}, id = 7) => ({ Node: { User: 7, Tags: null, ...node }, UserProfile: { ID: id } })
const status = (peer: object = {}, self: object = {}) => ({ BackendState: 'Running', Self: { UserID: 7, TailscaleIPs: ['100.64.0.1'], ...self }, Peer: { k: { ID: 'nB', UserID: 7, OS: 'linux', DNSName: 'Box.t1.ts.net.', TailscaleIPs: [IP], ...peer } } })
const ask = (w: object, s: object, ip = IP) => callerAt(ip, async (a) => JSON.stringify(a[0] === 'whois' ? w : s))

test('own computer: same account only', async () => {
  assert.deepEqual(await ask(who(), status()), { name: 'box', names: ['nB', IP, 'box.t1.ts.net'] })
  assert.equal(await ask(who({ User: 8 }), status()), 'other')
  assert.equal(await ask(who({}, 8), status()), 'other')
  assert.equal(await ask(who(), status({ UserID: 8 })), 'other')
  assert.equal(await ask(who({ Tags: ['tag:ci'] }), status()), 'other')
  assert.equal(await ask(who({ Sharer: 9 }), status()), 'other')
  assert.equal(await ask(who(), status({ ShareeNode: true })), 'other')
  assert.equal(await ask(who(), status({ OS: 'iOS' })), 'other')
  assert.equal(await ask(who(), status(), '100.64.0.1'), 'other') // this computer itself
  assert.equal(await ask(who(), status({}, { Tags: ['tag:server'] })), 'other')
  assert.equal(await ask(who(), { ...status(), BackendState: 'Stopped' }), 'unknown')
  assert.equal(await callerAt(IP, async () => { throw new Error('no tailscale') }), 'unknown')
})

const OWN: OwnComputer = { name: 'box', names: ['nB', 'box.t1.ts.net'] }
const from = (addr: string) => ({ incoming: { socket: { remoteAddress: addr } } })
const json = { 'content-type': 'application/json', host: '100.64.0.1:4000' }
function rig() {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const real = { ...tailnetSeam }, token = ensureToken(root), app = createApp(ctx, token)
  const who: { caller: Caller; said: 'yes' | 'no' | 'silent'; asked: string[][] } = { caller: OWN, said: 'yes', asked: [] }
  tailnetSeam.callerAt = async () => who.caller
  tailnetSeam.vouched = async (...a) => { who.asked.push(a.slice(0, 3) as string[]); return who.said }
  const pair = (o: { addr?: string; headers?: Record<string, string>; body?: object } = {}) => app.request('/pair/tailnet', { method: 'POST', headers: { ...json, ...o.headers }, body: JSON.stringify({ label: 'Air', platform: 'darwin', machineId: 'm1', nonce: 'n1', ...o.body }) }, from(o.addr ?? IP))
  const put = (body: object, t = token) => app.request('/api/devices/pair/tailnet', { method: 'PUT', headers: { ...json, host: 'localhost', authorization: `Bearer ${t}` }, body: JSON.stringify(body) }, from('127.0.0.1'))
  const own = (method: string, path: string, t = token) => app.request(path, { method, headers: { authorization: `Bearer ${t}` } }, from('127.0.0.1'))
  const view = async () => (await (await own('GET', '/api/devices/pair/tailnet')).json()) as { on: boolean; wait?: boolean; revoked: string[][]; inside: string[][]; news: { id: string; name: string; times: number; gone?: true }[] }
  return { ctx, root, token, app, who, pair, put, own, view, cleanup: () => { Object.assign(tailnetSeam, real); cleanup() } }
}
const errorOf = async (r: Response) => ((await r.json()) as { error: string }).error

test('POST /pair/tailnet: on until the owner turns it off, direct tailnet callers only, owner grant without secrets', async () => {
  const { app, who, pair, put, own, view, cleanup } = rig()
  try {
    const offered = async (addr = IP) => (await (await app.request('/pair/tailnet', { headers: { host: '100.64.0.1:4000' } }, from(addr))).json()) as { on: boolean }
    assert.deepEqual(await offered(), { on: true })
    assert.deepEqual(await offered('192.168.1.9'), { on: false }) // nothing for a caller outside the tailnet
    assert.equal((await put({ on: false }, 'nope')).status, 401)
    assert.equal((await put({ on: false })).status, 200)
    assert.deepEqual(await offered(), { on: false })
    assert.equal((await pair()).status, 403)
    assert.equal((await put({ on: true })).status, 200)

    for (const addr of ['127.0.0.1', '192.168.1.9', '100.128.0.1']) assert.equal((await pair({ addr, headers: addr === '127.0.0.1' ? { host: 'localhost', 'tailscale-user-login': 'me@x.com' } : {} })).status, 403, addr)
    assert.equal((await pair({ addr: '100.64.0.20', headers: { host: 'evil.example' } })).status, 403) // DNS rebinding
    assert.equal((await pair({ addr: '100.64.0.21', headers: { origin: 'https://evil.example' } })).status, 403)
    assert.equal((await pair({ addr: '100.64.0.22', headers: { 'content-type': 'text/plain' } })).status, 415)
    // through a proxy: the socket is the proxy's, so it does not say who asks
    for (const h of ['x-forwarded-for', 'forwarded', 'x-real-ip', 'via']) {
      assert.equal((await pair({ headers: { [h]: '203.0.113.5' } })).status, 403, h)
      assert.equal((await app.request('/pair/tailnet', { headers: { [h]: '203.0.113.5' } }, from(IP))).status, 403, h)
    }
    for (const addr of ['127.0.0.1', '192.168.1.9']) assert.equal((await app.request('/pair/tailnet', { headers: addr === '127.0.0.1' ? { host: 'localhost' } : {} }, from(addr))).status, 403, addr) // whether it is on is told to tailnet callers only
    assert.equal((await pair({ addr: '100.64.0.23', body: { platform: 'ios' } })).status, 403)
    who.caller = 'other'
    assert.equal((await pair({ addr: '100.64.0.24' })).status, 403)
    who.caller = 'unknown' // Tailscale did not answer: refused too, and the reason is said
    const unsure = await pair({ addr: '100.64.0.25' })
    assert.equal(unsure.status, 503)
    assert.match(await errorOf(unsure), /could not ask Tailscale/)
    who.caller = OWN
    assert.deepEqual(who.asked, []) // nobody else is asked back

    const r = await pair()
    assert.equal(r.status, 200)
    const j = (await r.json()) as { deviceId: string; deviceToken: string; grant: string; secrets: boolean }
    assert.deepEqual([j.deviceId, j.grant, j.secrets], ['m1', 'owner', false])
    assert.deepEqual(who.asked, [[IP, 'n1', 'm1']])
    assert.equal((await put({ on: false }, j.deviceToken)).status, 403) // a paired computer cannot change the switch
    assert.equal((await pair()).status, 409) // its token is in use: never replaced
    assert.equal((await own('DELETE', '/api/devices/m1')).status, 200)
    const gone = await pair()
    assert.deepEqual([gone.status, ((await gone.json()) as { reason?: string }).reason], [409, 'removed']) // only a code brings it back
    assert.deepEqual((await view()).revoked, [['m1', 'nB', 'box.t1.ts.net', IP]])
  } finally { cleanup() }
})

test('POST /pair/tailnet: nothing without the word of the Tabs there', async () => {
  const { ctx, who, pair, cleanup } = rig()
  try {
    const old = await pair({ body: { nonce: undefined } })
    assert.equal(old.status, 403)
    assert.match(await errorOf(old), /^Update Tabs/)
    for (const [said, text] of [['no', /could not check that Tabs/], ['silent', /could not reach Tabs on this one/]] as const) {
      who.said = said
      const r = await pair()
      assert.equal(r.status, 403)
      assert.match(await errorOf(r), text)
    }
    assert.equal(ctx.store('devices').list().length, 0)
  } finally { cleanup() }
})

test('POST /pair/tailnet: a computer the owner removed or refused in the app stays out, by any of its names', async () => {
  const { pair, put, cleanup } = rig()
  const lists = (l: object) => put({ lists: { removed: [], refused: [], unsure: false, ...l } })
  const said = async (o?: Parameters<typeof pair>[0]) => { const r = await pair(o); return [r.status, ((await r.json()) as { reason?: string }).reason] }
  try {
    for (const name of ['m1', IP, 'box.t1.ts.net']) {
      assert.equal((await lists({ removed: [['someone'], [name]] })).status, 200)
      assert.deepEqual(await said(), [409, 'removed'], name)
      await lists({ refused: [[name]] })
      assert.deepEqual(await said(), [409, undefined], name)
    }
    await lists({ unsure: true }) // a refused one that never said which computer it is: it may be this one
    assert.deepEqual(await said({ addr: '100.64.0.31' }), [409, undefined])
    await lists({ removed: [['m2', 'other.t1.ts.net']] })
    assert.deepEqual(await said({ addr: '100.64.0.32' }), [200, undefined])
  } finally { cleanup() }
})

test('a revoked computer stays out under a new machine id at the same address, until it is paired with a code', async () => {
  const { app, token, pair, own, view, cleanup } = rig()
  const code = async () => ((await (await app.request('/api/devices/pair/start', { method: 'POST', headers: { ...json, host: 'localhost', authorization: `Bearer ${token}` }, body: JSON.stringify({ url: 'http://100.64.0.1:4000', grant: 'owner' }) }, from('127.0.0.1'))).json()) as { code: string }).code
  const withCode = async (machineId: string) => app.request('/pair/complete', { method: 'POST', headers: json, body: JSON.stringify({ code: await code(), label: 'x', platform: 'linux', machineId }) }, from(IP))
  try {
    assert.equal((await withCode('m1')).status, 200) // paired with a code: its address is known too
    assert.equal((await own('DELETE', '/api/devices/m1')).status, 200)
    for (const machineId of ['m1', 'm-new']) assert.equal((await pair({ body: { machineId } })).status, 409, machineId)
    assert.equal((await withCode('m-new')).status, 200)
    assert.deepEqual((await view()).revoked, [['m1']]) // its address is let back in
    assert.equal((await own('DELETE', '/api/devices/m-new')).status, 200)
    assert.equal((await pair({ body: { machineId: 'm-3' } })).status, 409)
  } finally { cleanup() }
})

test('a computer paired before addresses were kept is known by the one it asks from', async () => {
  const { ctx, app, who, view, cleanup } = rig()
  try {
    who.caller = { name: 'air', names: ['nA', '100.64.0.41', 'air.t1.ts.net'] }
    const now = Date.now()
    rows(ctx).put({ id: 'm-old', label: 'Air', platform: 'darwin', tokenHash: sha('t'), createdAt: now, lastSeenAt: now, grant: 'owner', names: ['air.t1.ts.net', '100.64.0.40'] })
    await app.request('/api/devices/me', { headers: { authorization: 'Bearer t', host: '100.64.0.1:4000' } }, from('100.64.0.41'))
    assert.deepEqual((await view()).inside, [['m-old', 'air.t1.ts.net', '100.64.0.41', 'nA']])
  } finally { cleanup() }
})

test('a server opened by a version from before this lets nobody in by itself until the owner was told', async () => {
  const { ctx, app, pair, put, view, cleanup } = rig()
  try {
    ctx.store<{ id: string; host?: string }>('device_settings').put({ id: 'extraBindHost', host: '100.64.0.1' })
    const offered = async () => ((await (await app.request('/pair/tailnet', { headers: json }, from(IP))).json()) as { on: boolean }).on
    assert.deepEqual([await offered(), (await pair()).status, (await view()).wait], [false, 403, true])
    assert.equal((await put({ told: true })).status, 200)
    assert.deepEqual([await offered(), (await pair()).status, (await view()).wait], [true, 200, undefined])
    await put({ on: false })
    await put({ told: true }) // being told never turns it back on
    assert.equal(await offered(), false)
  } finally { cleanup() }
})

test('one that came in by itself is told to the owner once it is in use, by the name Tailscale has for it', async () => {
  const { pair, put, own, view, cleanup } = rig()
  try {
    const { deviceToken } = (await (await pair({ body: { label: 'Your bank' } })).json()) as { deviceToken: string }
    assert.deepEqual((await view()).news, []) // it may never have got its token
    await own('GET', '/api/devices/me', deviceToken)
    const [n, ...more] = (await view()).news
    assert.deepEqual([n!.name, n!.times, n!.gone, more], ['box', 1, undefined, []])
    assert.equal((await put({ seen: [n!.id] }, deviceToken)).status, 403) // only the app here says that it was shown
    assert.equal((await put({ paired: ['box.t1.ts.net'] }, deviceToken)).status, 403)
    assert.equal((await view()).news.length, 1)
    await put({ seen: [n!.id] })
    assert.deepEqual((await view()).news, [])
  } finally { cleanup() }
})

/** Comes in by itself and uses it. */
async function enter(r: ReturnType<typeof rig>, body: object = {}, addr = IP): Promise<string> {
  const { deviceToken } = (await (await r.pair({ body, addr })).json()) as { deviceToken: string }
  assert.equal((await r.own('GET', '/api/devices/me', deviceToken)).status, 200)
  return deviceToken
}
const leave = (r: ReturnType<typeof rig>, token: string) => r.own('POST', '/api/devices/me/leave', token)

test('what the owner was not told yet stays, whatever its sign-in does: one line for each computer, however often it came in and under how many ids', async () => {
  const r = rig()
  try {
    const at = (i: number) => `100.64.1.${i}` // each address has its own limit on attempts
    r.who.caller = { name: 'other', names: ['nC', 'other.t1.ts.net'] }
    await leave(r, await enter(r, { machineId: 'm-c' }, at(200)))
    r.who.caller = OWN
    for (let i = 0; i < 120; i++) await leave(r, await enter(r, { machineId: `id-${i}` }, at(Math.floor(i / 8))))
    assert.deepEqual((await r.view()).news.map((n) => [n.name, n.times, n.gone]), [['other', 1, true], ['box', 120, true]])
    const shown = (await r.view()).news.map((n) => n.id)
    const token = await enter(r, { machineId: 'm1' }, at(100)) // while the notes are being shown
    await r.put({ seen: shown })
    assert.deepEqual((await r.view()).news.map((n) => [n.name, n.gone]), [['box', undefined]]) // it was not in them
    assert.equal((await r.own('DELETE', '/api/devices/m1')).status, 200) // the owner revokes it before the note
    assert.deepEqual((await r.view()).news.map((n) => [n.name, n.gone]), [['box', true]])
    assert.equal((await r.own('GET', '/api/devices/me', token)).status, 401)
  } finally { r.cleanup() }
})

test('"Paired with ..." speaks for the sign-in that computer made already, else for its next one, for five minutes', async (t) => {
  const r = rig(), news = async () => (await r.view()).news.length, paired = () => r.put({ paired: ['box.t1.ts.net', IP, 'm1'] })
  try {
    const first = await enter(r)
    await paired()
    assert.equal(await news(), 0)
    await leave(r, first)
    await leave(r, await enter(r, {}, '100.64.0.70'))
    assert.equal(await news(), 1) // the note was about the first
    await r.put({ seen: (await r.view()).news.map((n) => n.id) })
    await paired()
    r.who.caller = { name: 'other', names: ['nC', 'other.t1.ts.net'] }
    const thief = await enter(r, {}, '100.64.0.71')
    assert.deepEqual((await r.view()).news.map((n) => n.name), ['other']) // the id of the one that was named is not enough
    await leave(r, thief)
    r.who.caller = OWN
    const next = await enter(r, {}, '100.64.0.72')
    assert.equal(await news(), 1)
    await paired() // it is in already: nothing to say ahead
    await leave(r, next)
    const again = await enter(r, {}, '100.64.0.73')
    assert.equal(await news(), 2)
    await leave(r, again)
    await r.put({ seen: (await r.view()).news.map((n) => n.id) })
    await paired()
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60_000 })
    await enter(r, {}, '100.64.0.74')
    assert.equal(await news(), 1)
  } finally { r.cleanup() }
})

test('one that came in by itself takes along what it added when it leaves, also past one that left before it, with its open code and its offer', async () => {
  const r = rig(), post = (path: string, token: string, body: BodyInit, addr = '127.0.0.1') => r.app.request(path, { method: 'POST', duplex: 'half', headers: { ...json, ...(addr === IP ? {} : { host: 'localhost' }), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body } as RequestInit, from(addr))
  const start = JSON.stringify({ url: 'http://100.64.0.1:4000', grant: 'owner' }), code = async (token: string) => ((await (await post('/api/devices/pair/start', token, start)).json()) as { code: string }).code
  const redeem = async (c: string, machineId: string) => { const x = await post('/pair/complete', '', JSON.stringify({ code: c, label: machineId, platform: 'linux', machineId })); return x.status === 200 ? ((await x.json()) as { deviceToken: string }).deviceToken : x.status }
  const live = () => rows(r.ctx).list().filter((d) => !d.revokedAt).map((d) => d.id)
  /** A body that arrives only at `go`: the caller was let in before. */
  const slow = (body: string) => { let go!: () => void; const stream = new ReadableStream({ start(c) { go = () => { c.enqueue(new TextEncoder().encode(body)); c.close() } } }); return { stream, go } }
  const offer = JSON.stringify({ url: `http://${IP}:4000`, code: '12345678', name: 'Studio', machineId: 'm1' })
  const waiting = async () => ((await (await r.own('GET', '/api/devices/pair/back/waiting')).json()) as { waiting: number }).waiting
  try {
    for (const end of [(t: string) => leave(r, t), (t: string) => r.own('DELETE', '/api/devices/me', t)]) {
      const parent = await enter(r), child = await redeem(await code(parent), 'child') as string, below = await redeem(await code(child), 'below') as string
      assert.deepEqual(live().sort(), ['below', 'child', 'm1'])
      await leave(r, child)
      assert.deepEqual(live().sort(), ['below', 'm1']) // paired with a code: what it added stays
      assert.equal((await post('/api/devices/pair/back', parent, offer, IP)).status, 200)
      assert.equal(await waiting(), 1)
      const open = await code(parent), late = slow(start), lateOffer = slow(offer)
      const starting = post('/api/devices/pair/start', parent, late.stream), offering = post('/api/devices/pair/back', parent, lateOffer.stream, IP)
      await new Promise((f) => setTimeout(f, 20))
      assert.equal((await end(parent)).status, 200)
      late.go(); lateOffer.go()
      assert.deepEqual([(await starting).status, (await offering).status], [401, 401])
      assert.deepEqual([live(), await redeem(open, 'too-late'), await waiting(), (await r.own('GET', '/api/devices/me', below)).status], [[], 400, 0, 401])
    }
    // A code the owner's own app made is not its business.
    r.who.caller = { name: 'other', names: ['nC', 'other.t1.ts.net'] }
    const guest = await enter(r, { machineId: 'm2' }, '100.64.0.80'), mine = await code(r.token)
    await leave(r, guest)
    assert.equal(typeof await redeem(mine, 'm3'), 'string')
  } finally { r.cleanup() }
})

test('a no to a computer ends the access it got by itself, never one the owner gave it', async () => {
  const { ctx, pair, put, view, cleanup } = rig()
  try {
    await pair()
    const now = Date.now()
    rows(ctx).put({ id: 'm2', label: 'Air', platform: 'darwin', tokenHash: sha('t'), createdAt: now, lastSeenAt: now, grant: 'owner', names: ['100.64.0.50'] })
    await put({ lists: { removed: [], refused: [['box.t1.ts.net'], ['m2']], unsure: false } })
    assert.deepEqual((await view()).inside, [['m2', '100.64.0.50']])
  } finally { cleanup() }
})

test('which computer this is goes to the owner\'s own computers alone, and nothing to a page behind another name', async () => {
  const { ctx, app, who, cleanup } = rig()
  try {
    ctx.bridge.mintCredential('home', 'Desk', true)
    ctx.bridge.hello('home', { label: 'Desk', localRoot: '/', supervised: true, localToolPermission: 'readonly', capabilities: {} } as never)
    const ask = async (addr: string, headers: object = {}) => (await app.request('/pair/tailnet', { headers: { ...json, ...headers } }, from(addr))).json()
    assert.deepEqual(await ask('100.64.0.60'), { on: true, machineId: 'home' })
    assert.deepEqual(await ask('100.64.0.60', { host: 'evil.example' }), { on: false })
    who.caller = 'other'
    assert.deepEqual(await ask('100.64.0.61'), { on: true })
  } finally { cleanup() }
})

test('leaving a server ends this computer\'s sign-in there and keeps what it added; an ended or run-out one says which it is', async () => {
  const { ctx, app, own, view, pair, cleanup } = rig()
  try {
    const now = Date.now(), row = (id: string, more: object = {}) => rows(ctx).put({ id, label: id, platform: 'darwin', tokenHash: sha(id), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', ...more })
    row('m1'); row('phone', { platform: 'ios', parentDeviceId: 'm1' }); row('m-late', { expiresAt: now - 1 })
    assert.equal((await own('POST', '/api/devices/me/leave', 'm1')).status, 200)
    assert.equal((await own('GET', '/api/devices/me', 'm1')).status, 401)
    assert.equal((await own('GET', '/api/devices/me', 'phone')).status, 200)
    const proof = (token: string) => deviceProof('http://100.64.0.1:4000', token, (async (u: string) => app.request(u.replace('http://100.64.0.1:4000', ''))) as unknown as typeof fetch)
    assert.deepEqual(await Promise.all(['phone', 'm1', 'm-late', 'never'].map(proof)), ['proved', 'revoked', 'expired', 'stranger'])
    assert.deepEqual((await view()).revoked, []) // nobody removed it here, so it may come back
    assert.equal((await pair()).status, 200)
  } finally { cleanup() }
})

test('POST /pair/tailnet: a token that was never used may be asked for again, since the answer may have been lost; a used one stays', async () => {
  const { pair, own, cleanup } = rig()
  try {
    const got = async () => { const r = await pair(); return [r.status, ((await r.json()) as { deviceToken?: string }).deviceToken] as const }
    const [, lost] = await got(), [again, kept] = await got()
    assert.equal(again, 200)
    assert.equal((await own('GET', '/api/devices/me', lost)).status, 401)
    assert.equal((await own('GET', '/api/devices/me', kept)).status, 200)
    assert.equal((await got())[0], 409)
    assert.equal((await own('GET', '/api/devices/me', kept)).status, 200)
  } finally { cleanup() }
})
