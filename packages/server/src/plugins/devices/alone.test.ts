import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BindStatus, Device, PairCompleteResponse } from '@tabs/protocol'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { rows, sha, tailnetSeam } from './index.js'
import { idIn, idOut, machineIdIn } from './rules.js'
import type { OwnComputer } from './tailnetid.js'

// Computers that pair by themselves: how the owner's no holds, and what such a computer does not get.

const BOX: OwnComputer = { name: 'box', names: ['nB', '100.64.0.9', 'box.t1.ts.net'] }, STUDIO: OwnComputer = { name: 'studio', names: ['nC', '100.64.0.10', 'studio.t1.ts.net'] }
const BAD = ['me', 'pair', 'phone', '.', '..', 'a/b', 'a b', '', 'x'.repeat(201), '~bWU', 'é', 'a%2Fb', 'a?b', 'a\n']

function rig() {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const real = { ...tailnetSeam }, token = ensureToken(root), app = createApp(ctx, token), who = { caller: BOX }
  tailnetSeam.callerAt = async () => who.caller
  tailnetSeam.vouched = async () => 'yes'
  const here = () => who.caller.names[1]!
  const call = (method: string, path: string, o: { token?: string | null; body?: unknown; addr?: string } = {}) => {
    const t = o.token === undefined ? token : o.token, addr = o.addr ?? '127.0.0.1'
    return app.request(path, { method, duplex: 'half', headers: { 'content-type': 'application/json', host: addr === '127.0.0.1' ? 'localhost' : '100.64.0.1:4000', ...(t ? { authorization: `Bearer ${t}` } : {}) }, ...(method === 'GET' ? {} : { body: o.body instanceof ReadableStream ? o.body : JSON.stringify(o.body ?? {}) }) } as RequestInit, { incoming: { socket: { remoteAddress: addr } } })
  }
  const json = async <T>(r: Response | Promise<Response>) => (await (await r).json()) as T
  const alone = (machineId: string, addr = here()) => call('POST', '/pair/tailnet', { token: null, addr, body: { label: 'x', platform: 'linux', machineId, nonce: 'n1' } })
  /** Asks by itself: 'in', or why not. */
  const said = async (machineId: string) => { const r = await alone(machineId), j = await json<{ reason?: string; error?: string }>(r); return r.status === 200 ? 'in' : [r.status, j.reason ?? j.error!] as const }
  /** Comes in by itself and uses it. */
  const enter = async (machineId: string) => { const { deviceToken } = await json<PairCompleteResponse>(alone(machineId)); assert.equal((await call('GET', '/api/devices/me', { token: deviceToken })).status, 200); return deviceToken }
  const code = async (body: object = {}) => (await json<{ code: string }>(call('POST', '/api/devices/pair/start', { body: { url: 'http://100.64.0.1:4000', ...body } }))).code
  const redeem = (c: string, machineId?: string, platform = 'linux', addr = here()) => call('POST', '/pair/complete', { token: null, addr, body: { code: c, label: 'x', platform, ...(machineId === undefined ? {} : { machineId }) } })
  const withCode = async (body: object, machineId: string, platform?: string) => { const r = await redeem(await code(body), machineId, platform); assert.equal(r.status, 200, await r.clone().text()); return ((await r.json()) as PairCompleteResponse).deviceToken }
  const status = async (path: string, t: string) => (await call('GET', path, { token: t })).status
  const live = () => rows(ctx).list().filter((d) => !d.revokedAt).map((d) => d.id).sort()
  const revoke = async (id: string) => (await call('DELETE', `/api/devices/${encodeURIComponent(id)}`)).status
  const leave = async (t: string) => assert.equal((await call('POST', '/api/devices/me/leave', { token: t })).status, 200)
  const put = (body: object) => call('PUT', '/api/devices/pair/tailnet', { body })
  const view = () => json<{ inside: string[][]; revoked: string[][]; news: { id: string; name: string }[] }>(call('GET', '/api/devices/pair/tailnet'))
  const bind = (body?: object) => json<BindStatus>(body ? call('PUT', '/api/bind', { body }) : call('GET', '/api/bind'))
  return { ctx, app, who, call, json, alone, said, enter, code, redeem, withCode, status, live, revoke, leave, put, view, bind, cleanup: () => { Object.assign(tailnetSeam, real); cleanup() } }
}

test('a computer id is one that Revoke can name: no part of a device route, and nothing an address changes on the way', async () => {
  const r = rig()
  try {
    for (const id of BAD) assert.equal(machineIdIn.safeParse(id).success, false, JSON.stringify(id))
    for (const id of ['m1', 'a', 'A.b_c:d-9', 'x'.repeat(200), '7e4c1f52-2f0c-4d9b-9a52-0d6f3f0c3f11', 'mine', '...a']) assert.equal(machineIdIn.safeParse(id).success, true, id)
    const words = new Set(r.app.routes.flatMap((x) => /^\/api\/devices\/([^/:*]+)(\/|$)/.exec(x.path)?.[1] ?? []))
    assert.ok(words.size >= 3, [...words].join())
    for (const w of words) assert.equal(machineIdIn.safeParse(w).success, false, `"${w}" stands in a route, so rules.ts has to refuse it as an id`)

    const token = await r.withCode({ grant: 'owner' }, 'm-ok'), before = r.live()
    const vouch = async (machineId: string) => { const x = await r.call('POST', '/api/devices/pair/vouch', { body: { url: 'http://100.64.0.9:4000', machineId } }); return [x.status, (await r.json<{ error: string }>(x)).error] as const }
    assert.equal((await vouch('m-ok'))[0], 409) // a good id gets past the check: it is only not this computer's
    for (const [i, id] of BAD.entries()) {
      const addr = `100.64.9.${i}` // tries are counted per address
      assert.equal((await r.alone(id, addr)).status, 400, `alone ${id}`)
      assert.equal((await r.redeem(await r.code({ grant: 'owner' }), id, 'linux', addr)).status, 400, `code ${id}`)
      assert.deepEqual(await vouch(id), [400, 'machineId: That is not a usable computer id'])
      assert.equal((await r.call('POST', '/api/devices/pair/back', { token, addr: '100.64.0.9', body: { url: 'http://100.64.0.9:4000', code: '12345678', name: 'x', machineId: id } })).status, 400, `back ${id}`)
    }
    assert.deepEqual(r.live(), before)
  } finally { r.cleanup() }
})

test('a computer stored under an id that no address can carry is still removed by the id the list gives', async () => {
  const r = rig(), now = Date.now(), odd = ['me', 'pair', '.', '..', 'a/b', 'a\\b', '', '~bWU']
  try {
    for (const id of [...odd, 'm1']) { rows(r.ctx).put({ id, label: `L${id}`, platform: 'linux', tokenHash: sha(`t${id}`), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner' }); assert.equal(idIn(idOut(id)), id) }
    r.ctx.bridge.mintCredential('..x/', 'Only a machine')
    r.ctx.bridge.hello('..x/', { label: 'Only a machine', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: {} } as never)
    const list = await r.json<Device[]>(r.call('GET', '/api/devices'))
    assert.deepEqual(list.filter((d) => d.label.startsWith('L')).map((d) => d.label).sort(), [...odd, 'm1'].map((x) => `L${x}`).sort())
    assert.equal(list.find((d) => d.label === 'Lm1')!.id, 'm1')
    for (const d of list) assert.equal(await r.revoke(d.id), 200, d.label)
    assert.deepEqual([r.live(), await r.json<Device[]>(r.call('GET', '/api/devices'))], [[], []])
  } finally { r.cleanup() }
})

test('after Revoke, a code the app makes by itself does not let that computer back in, under any id; one with full control does', async () => {
  const r = rig(), link = [{ grant: 'owner', scope: 'code' }, { grant: 'owner', scope: 'mesh' }]
  try {
    await r.enter('m1')
    assert.equal(await r.revoke('m1'), 200)
    for (const [body, id] of [[link[0], 'm1'], [link[0], 'm-new'], [link[1], undefined]] as const) {
      const c = await r.code(body), no = await r.redeem(c, id)
      assert.deepEqual([no.status, (await r.json<{ reason?: string }>(no)).reason], [403, 'removed'], `${JSON.stringify(body)} ${id}`)
      r.who.caller = STUDIO // another computer is not kept out with it, and the no did not use the code up
      assert.equal((await r.redeem(c, `m-studio-${id}`)).status, 200)
      r.who.caller = BOX
    }
    r.who.caller = { ...BOX, names: ['nB', '100.64.0.19', 'box.t1.ts.net'] } // its address changed: Tailscale still knows it
    assert.equal((await r.redeem(await r.code(link[0]), 'm-newer')).status, 403)
    r.who.caller = BOX
    await r.withCode({ grant: 'owner' }, 'm2')
    await r.withCode(link[0]!, 'm-new')
    assert.equal(await r.revoke('m-new'), 200) // only the link: the computer is still in, and may make a new one
    await r.withCode(link[0]!, 'm-new')
    assert.equal(await r.revoke('m2'), 200)
    assert.equal(await r.revoke('m-new'), 200)
    assert.equal((await r.redeem(await r.code(link[0]), 'm-new')).status, 403)
  } finally { r.cleanup() }
})

test('turning it off ends the sign-ins nobody used, whose computers were never named to the owner; they may ask again', async () => {
  const r = rig()
  try {
    const used = await r.enter('m1')
    r.who.caller = STUDIO
    const { deviceToken: unused } = await r.json<PairCompleteResponse>(r.alone('m2'))
    assert.deepEqual(r.live(), ['m1', 'm2'])
    assert.equal((await r.put({ on: false })).status, 200)
    assert.deepEqual(r.live(), ['m1'])
    assert.deepEqual([await r.status('/api/devices/me', used), await r.status('/api/devices/me', unused)], [200, 401])
    assert.deepEqual((await r.view()).revoked, []) // no word about that computer
    await r.put({ on: true })
    assert.equal(await r.said('m2'), 'in')
  } finally { r.cleanup() }
})

test('opening the server lets computers in only when whoever opened it says that the owner was told', async () => {
  const r = rig(), host = '100.64.0.1'
  try {
    assert.equal((await r.bind({ host })).autoPair, 'wait')
    assert.equal((await r.bind({ host, told: false })).autoPair, 'wait')
    assert.equal((await r.said('m1'))[0], 403)
    assert.equal((await r.bind({ host: null, told: true })).autoPair, 'on') // closed: nothing to wait for
    assert.equal((await r.bind({ host })).autoPair, 'wait') // and closing it told nobody anything
    assert.equal((await r.bind({ host, told: true })).autoPair, 'on')
    assert.equal(await r.said('m1'), 'in')
    await r.put({ on: false })
    assert.equal((await r.bind({ host, told: true })).autoPair, 'off') // never back on
    assert.equal((await r.call('PUT', '/api/bind', { body: { host, told: 'yes' } })).status, 400)
  } finally { r.cleanup() }
})

test('who came in by itself is listed by Tailscale\'s name, also when no app says so and after its access ended', async () => {
  const r = rig()
  try {
    assert.equal((await r.bind()).cameIn, undefined)
    const token = await r.enter('m1')
    r.who.caller = STUDIO
    await r.enter('m2'); await r.alone('m3') // never used: it may not have got it
    await r.withCode({ grant: 'owner' }, 'm4')
    assert.deepEqual((await r.bind()).cameIn, [{ name: 'box' }, { name: 'studio' }])
    await r.leave(token)
    assert.deepEqual((await r.bind()).cameIn, [{ name: 'studio' }, { name: 'box', gone: true }])
    await r.put({ seen: (await r.view()).news.map((x) => x.id) }) // the app here told the owner of both
    assert.deepEqual((await r.bind()).cameIn, [{ name: 'studio' }])
  } finally { r.cleanup() }
})

test('Revoke ends every sign-in that computer made without a code, under whatever id, and no other', async () => {
  const r = rig()
  try {
    const first = await r.enter('m1'), second = await r.enter('m-other-id')
    await r.withCode({ grant: 'owner' }, 'm-coded')
    r.who.caller = STUDIO
    await r.enter('m-studio')
    assert.equal(await r.revoke('m1'), 200)
    assert.deepEqual(r.live(), ['m-coded', 'm-studio'])
    assert.deepEqual([await r.status('/api/devices/me', first), await r.status('/api/devices/me', second)], [401, 401])
    assert.equal(await r.revoke('m-coded'), 200) // one with a code takes no other along
    assert.deepEqual(r.live(), ['m-studio'])
  } finally { r.cleanup() }
})

test('Revoke counts for a computer that left a moment before: it stays out', async () => {
  const r = rig()
  try {
    await r.leave(await r.enter('m1'))
    assert.deepEqual((await r.view()).revoked, [])
    assert.equal(await r.revoke('m1'), 200)
    assert.deepEqual([await r.said('m1'), await r.said('m-new')], [[409, 'removed'], [409, 'removed']])
    assert.equal(await r.revoke('m1'), 404) // said once
  } finally { r.cleanup() }
})

test('a computer the owner last let in for less than full control does not get full control by itself', async () => {
  const r = rig(), limited = /limited access/
  const no = async (id: string) => { const [status, text] = await r.said(id) as [number, string]; assert.equal(status, 409, id); assert.match(text, limited) }
  try {
    const token = await r.withCode({}, 'm1')
    await no('m-new')
    await r.leave(token)
    await no('m1'); await no('m-new')
    r.who.caller = STUDIO // not its business
    assert.equal(await r.said('m-studio'), 'in')
    r.who.caller = BOX
    await new Promise((f) => setTimeout(f, 5)) // the last word counts, by its time
    await r.leave(await r.withCode({ grant: 'owner' }, 'm2'))
    assert.equal(await r.said('m1'), 'in')
  } finally { r.cleanup() }
})

test('what the app made for one job, or a browser on that computer, does not count as limited access', async () => {
  const r = rig()
  try {
    await r.withCode({ grant: 'owner', scope: 'code' }, 'm-link')
    await r.withCode({ grant: 'owner', scope: 'mesh' }, 'm-server')
    await r.withCode({}, 'chrome-1', 'web')
    assert.equal(await r.said('m1'), 'in')
  } finally { r.cleanup() }
})

test('"Paired with ..." goes by Tailscale\'s names: another computer under that machine id does not use it up', async () => {
  const r = rig()
  try {
    r.who.caller = STUDIO
    await r.enter('m1')
    await r.put({ seen: (await r.view()).news.map((x) => x.id) })
    await r.put({ paired: ['box.t1.ts.net', 'm1'] })
    r.who.caller = BOX
    await r.enter('m-box')
    assert.deepEqual((await r.view()).news, []) // the owner heard of this one in that line
  } finally { r.cleanup() }
})

test('a computer that is removed while its request is still coming gets no machine credential', async () => {
  const r = rig()
  try {
    for (const end of [(t: string) => r.leave(t), async () => void assert.equal(await r.revoke('m1'), 200)]) {
      const token = await r.enter('m1'), body = JSON.stringify({ machineId: 'm1', label: 'Box' })
      assert.equal((await r.call('POST', '/api/uc/credential', { token, body: { machineId: 'm1', label: 'Box' } })).status, 200)
      let go!: () => void
      const slow = new ReadableStream({ start(c) { go = () => { c.enqueue(new TextEncoder().encode(body)); c.close() } } })
      const asking = r.call('POST', '/api/uc/credential', { token, body: slow })
      await new Promise((f) => setTimeout(f, 20)) // it is let in now
      await end(token)
      go()
      assert.equal((await asking).status, 401)
      assert.equal(r.ctx.bridge.known('m1'), false)
    }
  } finally { r.cleanup() }
})

test('no computer can take the id of the `tabs` command, or what Tailscale calls another one', async () => {
  const r = rig()
  try {
    for (const id of ['cli', '100.64.0.10', 'studio.t1.ts.net', 'nCabcCNTRL', 'fd7a:115c:a1e0::9']) {
      r.who.caller = { ...BOX, names: ['nB', `100.64.8.${id.length}`] } // tries are counted per address
      assert.equal((await r.alone(id)).status, 400, id)
      assert.equal((await r.redeem(await r.code({ grant: 'owner' }), id)).status, 400, id)
    }
    assert.deepEqual(r.live(), [])
  } finally { r.cleanup() }
})

test('after Revoke, a computer that comes over IPv6, as `tailscale serve` can pass on, is still that computer', async () => {
  const r = rig(), v6 = 'fd7a:115c:a1e0::9', link = { grant: 'owner', scope: 'code' }
  const serve = async (body: object) => r.app.request('/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', host: 'mac.t1.ts.net', 'x-forwarded-for': v6, 'tailscale-user-login': 'me@x' }, body: JSON.stringify({ label: 'x', platform: 'linux', ...body }) }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })
  try {
    r.who.caller = { ...BOX, names: [...BOX.names, v6] }
    assert.equal((await serve({ code: await r.code({ grant: 'owner' }), machineId: 'm1' })).status, 200)
    assert.deepEqual(rows(r.ctx).get('m1')!.names, [v6])
    assert.equal(await r.revoke('m1'), 200)
    assert.deepEqual(await r.said('m2'), [409, 'removed'])
    assert.equal((await serve({ code: await r.code(link) })).status, 403)
    // One it knows by its IPv4 address learns the other kind beside it.
    r.who.caller = STUDIO
    const t = await r.withCode({ grant: 'owner' }, 'm3')
    await r.app.request('/api/devices/me', { headers: { authorization: `Bearer ${t}`, host: 'mac.t1.ts.net', 'x-forwarded-for': 'fd7a:115c:a1e0::10', 'tailscale-user-login': 'me@x' } }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })
    assert.deepEqual(rows(r.ctx).get('m3')!.names, ['100.64.0.10', 'fd7a:115c:a1e0::10'])
  } finally { r.cleanup() }
})

test('a copy of a revoked computer\'s data that pairs with a code does not undo that Revoke; the computer itself does', async () => {
  const r = rig()
  try {
    await r.enter('m1')
    assert.equal(await r.revoke('m1'), 200)
    r.who.caller = STUDIO
    const copy = await r.withCode({ grant: 'owner' }, 'm1')
    r.who.caller = BOX
    assert.deepEqual(await r.said('zz'), [409, 'removed'])
    r.who.caller = STUDIO
    await r.leave(copy)
    r.who.caller = BOX
    assert.deepEqual(await r.said('m1'), [409, 'removed'])
    r.who.caller = { ...BOX, names: ['nB', '100.64.0.19', 'box.t1.ts.net'] } // the same computer at a new address, by a code from the owner
    await r.leave(await r.withCode({ grant: 'owner' }, 'm1'))
    assert.equal(await r.said('m1'), 'in')
  } finally { r.cleanup() }
})

test('a code the app handed to a computer by itself ends when the owner says no to that computer; one a person was shown does not', async () => {
  const r = rig(), full = { grant: 'owner' }, to = ['m1', '100.64.0.9'], lists = (more: object) => ({ lists: { removed: [], refused: [], unsure: false, ...more } })
  try {
    const works = async (c: string) => (await r.redeem(c, 'm1')).status
    const other = await r.enter('m-other') // another sign-in of that computer
    const revoked = await r.code({ ...full, to })
    assert.equal(await r.revoke('m-other'), 200)
    assert.equal(await works(revoked), 400)
    assert.equal(await r.status('/api/devices/me', other), 401)
    for (const more of [{ removed: [['m1', 'box.t1.ts.net']] }, { refused: [['100.64.0.9']] }]) {
      const c = await r.code({ ...full, to })
      await r.put(lists(more))
      assert.equal(await works(c), 400, JSON.stringify(more))
      const now = await r.code({ ...full, to }) // made after that: the owner pressed "Pair both ways"
      await r.put(lists(more))
      r.who.caller = { ...BOX, names: ['nB', '100.64.0.9'] }
      assert.equal(await works(now), 200)
      assert.equal(await r.revoke('m1'), 200)
      await r.put(lists({}))
    }
    const shown = await r.code(full)
    await r.put(lists({ removed: [['m1', '100.64.0.9']] }))
    assert.equal(await works(shown), 200)
  } finally { r.cleanup() }
})

test('the app and the daemon hear when each access was ended', async () => {
  const r = rig(), from = Date.now()
  try {
    await r.enter('m1')
    await r.revoke('m1')
    const v = (await r.view()) as unknown as { revoked: string[][]; revokedAt: number[] }
    assert.deepEqual([v.revoked.length, v.revokedAt.length, v.revokedAt[0]! >= from], [1, 1, true])
  } finally { r.cleanup() }
})
