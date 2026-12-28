import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BindStatus, Device, PairCompleteResponse } from '@tabs/protocol'
import { endedAt } from '@tabs/protocol/access'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import devices, { rows, sha, tailnetSeam } from './index.js'
import { idIn, idOut, machineIdIn } from './rules.js'
import type { OwnComputer } from './tailnetid.js'

// Computers that pair by themselves: how the owner's no holds, and what such a computer does not get.

const BOX: OwnComputer = { name: 'box', names: ['nB', '100.64.0.9', 'box.t1.ts.net'] }, STUDIO: OwnComputer = { name: 'studio', names: ['nC', '100.64.0.10', 'studio.t1.ts.net'] }
const BAD = ['me', 'pair', 'phone', '.', '..', 'a/b', 'a b', '', 'x'.repeat(201), '~bWU', 'é', 'a%2Fb', 'a?b', 'a\n']

function rig() {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const real = { ...tailnetSeam }, token = ensureToken(root), app = createApp(ctx, token), who = { caller: BOX }, out = { /** Tailscale here does not answer. */ silent: false }
  tailnetSeam.callerAt = async (ip) => out.silent ? 'unknown' : [who.caller, BOX, STUDIO].find((c) => c.names.includes(ip)) ?? 'other'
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
  const enter = async (machineId: string) => { const { deviceToken, error } = await json<PairCompleteResponse & { error?: string }>(alone(machineId)); assert.equal(error, undefined); assert.equal((await call('GET', '/api/devices/me', { token: deviceToken })).status, 200); return deviceToken }
  const code = async (body: object = {}) => (await json<{ code: string }>(call('POST', '/api/devices/pair/start', { body: { url: 'http://100.64.0.1:4000', ...body } }))).code
  const redeem = (c: string, machineId?: string, platform = 'linux', addr = here()) => call('POST', '/pair/complete', { token: null, addr, body: { code: c, label: 'x', platform, ...(machineId === undefined ? {} : { machineId }) } })
  const withCode = async (body: object, machineId: string, platform?: string) => { const r = await redeem(await code(body), machineId, platform); assert.equal(r.status, 200, await r.clone().text()); return ((await r.json()) as PairCompleteResponse).deviceToken }
  const status = async (path: string, t: string) => (await call('GET', path, { token: t })).status
  const live = () => rows(ctx).list().filter((d) => !d.revokedAt).map((d) => d.id).sort()
  const revoke = async (id: string) => (await call('DELETE', `/api/devices/${encodeURIComponent(id)}`)).status
  const leave = async (t: string) => assert.equal((await call('POST', '/api/devices/me/leave', { token: t })).status, 200)
  const put = (body: object) => call('PUT', '/api/devices/pair/tailnet', { body })
  const view = () => json<{ inside: string[][]; parts: string[]; revoked: string[][]; ended: { names: string[]; at: number }[]; news: { id: string; name: string }[] }>(call('GET', '/api/devices/pair/tailnet'))
  /** The link for coding sessions that a computer's server gets with nobody asked: its token. */
  const linked = async () => { const x = await redeem(await code({ grant: 'owner', scope: 'code' })); assert.equal(x.status, 200, await x.clone().text()); return ((await x.json()) as PairCompleteResponse).deviceToken }
  /** What the server of a linked computer asks all the time. */
  const drives = async (t: string, addr = here()) => (await call('GET', '/api/claude-code/sessions', { token: t, addr })).status === 200
  const bind = (body?: object) => json<BindStatus>(body ? call('PUT', '/api/bind', { body }) : call('GET', '/api/bind'))
  return Object.assign(out, { ctx, app, who, call, json, alone, said, enter, code, redeem, withCode, linked, drives, status, live, revoke, leave, put, view, bind, cleanup: () => { Object.assign(tailnetSeam, real); cleanup() } })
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
    assert.deepEqual(r.live().filter((id) => !id.startsWith('m-studio')), []) // its link went with it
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
    assert.equal(await r.revoke('m-coded'), 200)
    assert.deepEqual(r.live(), ['m-studio'])
  } finally { r.cleanup() }
})

test('Revoke on a sign-in with a code ends what that computer got without one too, also when the code took the place of one of those', async () => {
  for (const id of ['m1', 'm-new']) {
    const r = rig()
    try {
      const old = await r.enter('m-old'); await r.enter('m1')
      const link = await r.linked()
      await r.withCode({ grant: 'owner' }, id)
      await r.withCode({}, 'chrome-1', 'web')
      assert.equal(await r.revoke('chrome-1'), 200) // a browser there is not the computer
      assert.equal(await r.status('/api/devices/me', old), 200)
      assert.equal(await r.revoke(id), 200)
      assert.deepEqual([r.live(), await r.drives(link)], [[], false], id)
    } finally { r.cleanup() }
  }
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
    assert.deepEqual(rows(r.ctx).get('m1')!.names!.sort(), [...BOX.names, v6].sort()) // it came over this one; Tailscale knows the others
    assert.equal(await r.revoke('m1'), 200)
    assert.deepEqual(await r.said('m2'), [409, 'removed'])
    assert.equal((await serve({ code: await r.code(link) })).status, 403)
    // One it knows by its IPv4 address learns the other kind beside it.
    r.who.caller = STUDIO
    const t = await r.withCode({ grant: 'owner' }, 'm3')
    await r.app.request('/api/devices/me', { headers: { authorization: `Bearer ${t}`, host: 'mac.t1.ts.net', 'x-forwarded-for': 'fd7a:115c:a1e0::10', 'tailscale-user-login': 'me@x' } }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })
    assert.deepEqual(rows(r.ctx).get('m3')!.names!.sort(), [...STUDIO.names, 'fd7a:115c:a1e0::10'].sort())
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

test('its link for coding sessions ends with a computer\'s access, however that ends; a server link and another computer\'s link stay', async () => {
  type R = ReturnType<typeof rig>
  const alone = (r: R) => r.enter('m1'), full = (r: R) => r.withCode({ grant: 'owner' }, 'm1'), revoke = async (r: R) => assert.equal(await r.revoke('m1'), 200)
  for (const [how, enter, end] of [
    ['in by itself, Revoke', alone, revoke], ['with a code, Revoke', full, revoke], ['limited, Revoke', (r: R) => r.withCode({}, 'm1'), revoke],
    ['in by itself, may run nothing here', alone, (r: R) => r.put({ lists: { removed: [], refused: [['box.t1.ts.net']], unsure: false } })],
    ['in by itself, its app leaves', alone, (r: R, t: string) => r.leave(t)],
    ['in by itself, `tabs-daemon remove`', alone, (r: R, t: string) => r.call('DELETE', '/api/devices/me', { token: t })],
  ] as [string, (r: R) => Promise<string>, (r: R, t: string) => unknown][]) {
    const r = rig()
    try {
      r.who.caller = STUDIO
      const studio = await r.linked()
      r.who.caller = BOX
      const t = await enter(r), links = [await r.linked(), await r.linked()], server = await r.withCode({ grant: 'owner', scope: 'mesh' }, 'm-server')
      for (const l of links) assert.ok(await r.drives(l), how)
      await end(r, t)
      assert.equal(await r.status('/api/devices/me', t), 401, how)
      for (const l of links) assert.equal(await r.drives(l), false, how)
      assert.deepEqual([await r.status('/api/devices/me', server), await r.drives(studio, STUDIO.names[1])], [200, true], how)
      if (how.endsWith('its app leaves')) assert.equal(await r.said('m1'), 'in') // nobody said no: its ended links keep it out no more than its own sign-in does
    } finally { r.cleanup() }
  }
})

test('a computer that another one had added loses its links with it, and so does one with a limited code', async () => {
  for (const [how, end] of [['Revoke', (r: ReturnType<typeof rig>) => r.revoke('m1')], ['may run nothing here', (r: ReturnType<typeof rig>) => r.put({ lists: { removed: [], refused: [['box.t1.ts.net']], unsure: false } })]] as const) {
    const r = rig()
    try {
      const t = await r.enter('m1'), { code } = await r.json<{ code: string }>(r.call('POST', '/api/devices/pair/start', { token: t, body: { url: 'http://100.64.0.1:4000', grant: 'owner' } }))
      r.who.caller = STUDIO
      assert.equal((await r.redeem(code, 'm-studio')).status, 200)
      const link = await r.linked()
      assert.ok(await r.drives(link))
      await end(r)
      assert.deepEqual([r.live(), await r.drives(link), (await r.redeem(await r.code({ grant: 'owner', scope: 'code' }))).status], [[], false, 403], how)
    } finally { r.cleanup() }
  }
  const r = rig()
  try {
    await r.withCode({ grant: 'owner', scope: 'files' }, 'm1')
    const link = await r.linked()
    await r.revoke('m1')
    assert.deepEqual([r.live(), await r.drives(link)], [[], false])
  } finally { r.cleanup() }
})

test('its links work again once the computer is back in with full control, whichever way; not one the owner ended on its own, and not for another computer that has its address now', async () => {
  const full = { grant: 'owner' }
  for (const [how, enter, end, back] of [
    ['Revoke, then a code', (r) => r.withCode(full, 'm1'), (r) => r.revoke('m1'), (r) => r.withCode(full, 'm1')],
    ['Revoke, then a code under another id', (r) => r.enter('m1'), (r) => r.revoke('m1'), (r) => r.withCode(full, 'm2')],
    ['its app left and it came back by itself', (r) => r.enter('m1'), (r, t) => r.leave(t), (r) => r.enter('m1')],
  ] as [string, (r: ReturnType<typeof rig>) => Promise<string>, (r: ReturnType<typeof rig>, t: string) => unknown, (r: ReturnType<typeof rig>) => unknown][]) {
    const r = rig()
    try {
      const t = await enter(r), link = await r.linked(), own = await r.withCode({ ...full, scope: 'code' }, 'm-link'), itself = how.startsWith('its')
      if (!itself) assert.equal(await r.revoke('m-link'), 200) // that keeps the computer from coming back by itself
      await end(r, t)
      assert.equal(await r.drives(link), false, how)
      if (!itself) { await r.withCode({}, 'm-less'); assert.equal(await r.drives(link), false, how) } // a limited code is no way back
      await back(r)
      assert.deepEqual([await r.drives(link), await r.drives(own)], [true, itself], how)
      assert.ok(rows(r.ctx).list().find((d) => d.tokenHash === sha(link))!.expiresAt! > Date.now() + 29 * 86_400_000, how) // it may have been away for long
      await r.revoke(how.includes('another') ? 'm2' : 'm1')
      assert.equal(await r.drives(link), false, how)
    } finally { r.cleanup() }
  }
  const r = rig(), now = Date.now(), at = BOX.names[1]!
  try { // As an older version kept them: by the address alone.
    for (const [id, more] of [['m1', {}], ['l1', { scope: 'code' }]] as const) rows(r.ctx).put({ id, label: id, platform: 'linux', tokenHash: sha(id), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', names: [at], ...more })
    await r.revoke('m1')
    r.who.caller = { ...STUDIO, names: ['nC', at, 'studio.t1.ts.net'] }
    await r.withCode(full, 'm-studio')
    assert.deepEqual([await r.drives('l1'), (await r.view()).revoked.flat().includes(at)], [false, false]) // nor does it keep that one out
    r.who.caller = BOX
    await r.withCode(full, 'm1')
    assert.equal(await r.drives('l1'), true)
  } finally { r.cleanup() }
})

test('a code for less than full control does not wipe the owner\'s no: its server still runs nothing here and gets no link; one for full control does', async () => {
  const r = rig(), view = async () => { const { ended, inside } = await r.view(), at = { machineId: 'm1', hosts: [BOX.names[1]!] }, full = rows(r.ctx).list().filter((d) => d.grant === 'owner' && !d.scope).map((d) => d.id); return endedAt(at, { ended, inside, revoked: [], full }) !== undefined }
  try {
    await r.withCode({ grant: 'owner' }, 'm1')
    await r.revoke('m1')
    for (const less of [{}, { grant: 'owner', scope: 'files' }]) {
      const t = await r.withCode(less, 'm1')
      assert.deepEqual([r.live(), await r.status('/api/devices/me', t), await view()], [['m1'], 200, true])
      assert.equal((await r.redeem(await r.code({ grant: 'owner', scope: 'code' }))).status, 403)
      await r.revoke('m1')
    }
    await r.leave(await r.withCode({ grant: 'owner' }, 'm1'))
    assert.deepEqual([await view(), (await r.view()).ended.some((e) => ['m1', ...BOX.names].some((n) => e.names.includes(n))), await r.said('m1')], [false, false, 'in']) // nothing of the earlier no is left
  } finally { r.cleanup() }
})

test('an address that Tailscale gave to another computer since does not make the two one: neither\'s end is the other\'s, and neither\'s yes', async () => {
  const r = rig(), link = { grant: 'owner', scope: 'code' }, now = { ...STUDIO, names: ['nC', BOX.names[1]!, 'studio.t1.ts.net'] }
  try {
    await r.enter('m1')
    const boxLink = await r.linked()
    r.who.caller = STUDIO
    const t = await r.enter('m-studio'), studioLink = await r.linked()
    r.who.caller = now // the box is off
    for (const x of [t, studioLink]) assert.equal((await r.call('GET', '/api/claude-code/sessions', { token: x, addr: now.names[1] })).status, 200)
    await r.revoke('m1')
    assert.deepEqual([await r.status('/api/devices/me', t), await r.drives(studioLink), rows(r.ctx).list().some((d) => d.tokenHash === sha(boxLink) && !d.revokedAt)], [200, true, false])
    await r.leave(t)
    assert.equal(await r.said('m-studio'), 'in') // nobody said no to this one
    await r.withCode({ grant: 'owner' }, 'm-studio-2')
    r.who.caller = { ...BOX, names: ['nB', '100.64.0.19', 'box.t1.ts.net'] }
    assert.deepEqual([(await r.redeem(await r.code(link))).status, await r.said('m-new')], [403, [409, 'removed']])
  } finally { r.cleanup() }
})

test('ending only a link for coding sessions, a browser\'s sign-in or one of two full ones keeps the computer\'s links', async () => {
  const r = rig()
  try {
    await r.withCode({ grant: 'owner' }, 'm1'); await r.withCode({ grant: 'owner' }, 'm2'); await r.withCode({}, 'chrome-1', 'web')
    const one = await r.withCode({ grant: 'owner', scope: 'code' }, 'm-link'), two = await r.linked()
    assert.equal(await r.revoke('m-link'), 200)
    assert.deepEqual([await r.drives(one), await r.drives(two), (await r.view()).ended], [false, true, []])
    assert.deepEqual([await r.revoke('chrome-1'), await r.revoke('m1'), await r.drives(two)], [200, 200, true])
    assert.deepEqual([await r.revoke('m2'), await r.drives(two)], [200, false])
  } finally { r.cleanup() }
})

test('a link from before names were kept ends too, also when its computer was off at the Revoke or has a new address', async () => {
  const r = rig(), now = Date.now(), at = BOX.names[1]!, link = { grant: 'owner', scope: 'code' } as const
  const old = (id: string, more: object = {}) => rows(r.ctx).put({ id, label: id, platform: 'linux', tokenHash: sha(id), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, grant: 'owner', ...more })
  const proof = (t: string, addr = at) => r.app.request(`/device-proof?k=${sha(t).slice(0, 12)}&nonce=${'a'.repeat(16)}`, { headers: { host: '100.64.0.1:4000' } }, { incoming: { socket: { remoteAddress: addr } } })
  try {
    // Both were seen since: found at once.
    old('m1'); old('l1', link); old('l-other', link)
    assert.deepEqual([await r.drives('l1'), await r.drives('l-other', '100.64.0.10'), (await r.call('GET', '/api/agents', { token: 'm1', addr: at })).status], [true, true, 200])
    await r.revoke('m1')
    assert.deepEqual(r.live(), ['l-other'])
    // The link was not: at its first request.
    old('m2', { names: [at] }); old('l2', { ...link, lastSeenAt: now - 1e6 }) // long unseen: a request that got through would write it back as live
    await r.revoke('m2')
    assert.deepEqual([r.live(), await r.drives('l2'), r.live()], [['l-other', 'l2'].sort(), false, ['l-other']])
    // Neither was: once that computer asks whether it is still paired, whichever comes first.
    for (const first of ['link', 'computer']) {
      for (const d of rows(r.ctx).list()) if (d.revokedAt) rows(r.ctx).del(d.id)
      old('m3'); old('l3', link)
      await r.revoke('m3')
      if (first === 'link') assert.equal(await r.drives('l3'), true) // nobody can tell yet whose it is
      await proof('m3')
      assert.equal(await r.drives('l3'), false, first)
      assert.deepEqual(r.live(), ['l-other'], first)
    }
    // It moved: its link kept every name, and one that kept only the address is known again at the new one.
    for (const d of rows(r.ctx).list()) if (d.revokedAt) rows(r.ctx).del(d.id)
    const main = await r.withCode({ grant: 'owner' }, 'm4')
    const t = await r.linked()
    assert.ok(BOX.names.every((n) => rows(r.ctx).list().find((d) => d.tokenHash === sha(t))!.names!.includes(n)))
    old('l4', { ...link, names: ['100.64.0.77'] })
    r.who.caller = { ...BOX, names: ['nB', '100.64.0.19', 'box.t1.ts.net'] }
    await r.call('GET', '/api/agents', { token: main, addr: '100.64.0.19' })
    await r.revoke('m4')
    assert.deepEqual([await r.drives(t), r.live()], [false, ['l-other', 'l4'].sort()])
    assert.equal(await r.drives('l4'), false)
    // At the old address of an ended one, while its own computer is still in at the address before: its other sign-in was only not used from there yet.
    old('m8', { names: ['100.64.0.80'] }); old('m9', { names: ['100.64.0.90'] }); old('l9', { ...link, names: ['100.64.0.90'] })
    await r.revoke('m8')
    assert.deepEqual([await r.drives('l9', '100.64.0.80'), (await r.call('GET', '/api/agents', { token: 'm9', addr: '100.64.0.80' })).status, await r.drives('l9', '100.64.0.80')], [true, 200, true])
    // Whoever is asked about a sign-in that works can ask here in its name: that says nothing about where it is.
    old('m5', { names: ['100.64.0.50'] })
    await proof('m5', '100.64.0.10')
    assert.deepEqual(rows(r.ctx).get('m5')!.names, ['100.64.0.50'])
    // Nor is an ended one put at the place of a computer that is in: that one would count as ended too.
    old('m6', { names: ['100.64.0.60'] }); old('m7')
    await r.revoke('m7')
    await proof('m7', '100.64.0.60')
    assert.equal((await r.view()).ended.some((e) => e.names.includes('100.64.0.60')), false)
  } finally { r.cleanup() }
})

test('`ended` names the computers whose access the owner here ended, not those that left or a link that was undone', async () => {
  const r = rig(), from = Date.now(), ids = async () => (await r.view()).ended.map((x) => x.names[0]).sort()
  try {
    await r.enter('m1')
    await r.revoke('m1')
    const [e, ...more] = (await r.view()).ended
    assert.deepEqual([e!.names.sort(), e!.at >= from && e!.at <= Date.now(), more], [['m1', ...BOX.names].sort(), true, []])
    r.who.caller = STUDIO
    const c1 = await r.withCode({ grant: 'owner' }, 'm-daemon')
    assert.equal((await r.call('DELETE', '/api/devices/me', { token: c1 })).status, 200) // `tabs-daemon remove` there
    await r.linked() // the owner here said no no, so its server may still have one: it may run things here
    await r.leave(await r.withCode({ grant: 'owner' }, 'm-app'))
    await r.withCode({ grant: 'owner', scope: 'code' }, 'm-link'); await r.withCode({ grant: 'owner', scope: 'mesh' }, 'm-server'); await r.withCode({}, 'chrome-1', 'web')
    for (const id of ['m-link', 'm-server', 'chrome-1']) assert.equal(await r.revoke(id), 200)
    assert.deepEqual(await ids(), ['m1'])
    r.who.caller = { ...BOX, names: ['nD', '100.64.0.40'] }
    assert.equal((await r.call('DELETE', '/api/devices/me', { token: await r.withCode({ grant: 'owner' }, 'm-daemon') })).status, 200)
    assert.ok((await r.view()).revoked.some((g) => g[0] === 'm-daemon'))
    assert.deepEqual(await r.said('m-daemon'), [409, 'removed']) // it does not come back by itself either
    assert.equal(await r.revoke('m-daemon'), 200) // the owner's no, a moment later, counts
    assert.deepEqual(await ids(), ['m-daemon', 'm1'])
    assert.equal(await r.revoke('m-daemon'), 404)
    // What an ended computer had added went with it by the same no; a code for full control takes the no back.
    const parent = await r.withCode({ grant: 'owner' }, 'm-daemon'), c = (await r.json<{ code: string }>(r.call('POST', '/api/devices/pair/start', { token: parent, body: { url: 'http://100.64.0.1:4000', grant: 'owner' } }))).code
    assert.equal((await r.redeem(c, 'm-child', 'linux', '100.64.0.30')).status, 200)
    assert.deepEqual(await ids(), ['m1'])
    await r.revoke('m-daemon')
    assert.deepEqual(await ids(), ['m-child', 'm-daemon', 'm1'])
  } finally { r.cleanup() }
})

test('a code for full control from the owner takes the place of a sign-in that was made without one; no other code does, and it stays unspent', async () => {
  const r = rig(), full = { grant: 'owner' }, hop = () => { r.who.caller = { ...BOX, names: ['nB', `100.64.8.${++n}`, 'box.t1.ts.net'] } }, me = async (t: string) => r.json<{ alone?: true }>(r.call('GET', '/api/devices/me', { token: t }))
  const mint = async (token: string, body: object = full) => (await r.json<{ code: string }>(r.call('POST', '/api/devices/pair/start', { token, body: { url: 'http://100.64.0.1:4000', ...body } }))).code
  let n = 0 // tries are counted per address; Tailscale still knows it at another one
  try {
    const first = await r.enter('m1')
    assert.equal((await me(first)).alone, true)
    const child = ((await (await r.redeem(await mint(first), 'm-child', 'linux', '100.64.0.30')).json()) as PairCompleteResponse).deviceToken
    const refused = async (c: string, id = 'm1') => { if (r.who.caller !== STUDIO) hop(); const x = await r.redeem(c, id); assert.deepEqual([x.status, (await r.json<{ error: string }>(x)).error], [409, 'That computer is already paired.']) }
    for (const [i, less] of [{}, { grant: 'owner', scope: 'code' }, { grant: 'owner', scope: 'mesh' }, { scope: 'runner' }].entries()) {
      const c = await r.code(less)
      await refused(c)
      assert.equal((await r.redeem(c, `m-less-${i}`)).status, 200) // it was not used up
    }
    await refused(await mint(first)) // its own code is no yes of the owner, nor one of what it added
    await refused(await mint(child))
    assert.equal((await me(first)).alone, true)

    const code = await r.code(full)
    r.who.caller = STUDIO
    await refused(code) // another computer with a copy of its data
    hop() // itself
    const x = await r.redeem(code, 'm1')
    assert.equal(x.status, 200)
    const second = ((await x.json()) as PairCompleteResponse).deviceToken
    assert.equal('alone' in (await me(second)), false)
    assert.deepEqual([await r.status('/api/devices/me', first), await r.status('/api/devices/me', child)], [401, 200]) // what it added stays
    await refused(await r.code(full)) // made with a code now
    r.who.caller = STUDIO
    // Without an answer from Tailscale, the address says who it is.
    const third = await r.enter('m-studio')
    tailnetSeam.callerAt = async () => 'unknown'
    assert.equal((await r.redeem(await r.code(full), 'm-studio')).status, 200)
    assert.equal(await r.status('/api/devices/me', third), 401)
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

/** The box once it was taken out of Tailscale and added again: another address, node id and DNS name. */
const AGAIN: OwnComputer = { name: 'box-1', names: ['nB2', '100.64.0.19', 'box-1.t1.ts.net'] }
const answered = () => new Promise((f) => setTimeout(f, 5))

test('a computer that is new to Tailscale is still the one it was: Revoke ends its links and other sign-ins from before and after, and it stays out under any id', async () => {
  for (const how of ['by itself', 'with a code']) for (const silent of [false, true]) {
    const r = rig(), what = `${how}, ${silent ? 'Tailscale silent at first' : 'named at once'}`
    try {
      const main = how === 'by itself' ? await r.enter('m1') : await r.withCode({ grant: 'owner' }, 'm1'), other = await r.enter('m-other'), before = await r.linked()
      r.who.caller = AGAIN
      r.silent = silent
      assert.equal((await r.call('GET', '/api/agents', { token: main, addr: '100.64.0.19' })).status, 200)
      await answered()
      r.silent = false
      const after = await r.linked(), second = await r.enter('m-second')
      assert.ok(await r.drives(after), what)
      if (!silent) assert.deepEqual(rows(r.ctx).get('m1')!.names!.sort(), ['nB', 'box.t1.ts.net', ...AGAIN.names].sort(), what)
      assert.equal(await r.revoke('m1'), 200)
      assert.deepEqual(r.live(), [], what)
      assert.deepEqual([await r.drives(before), await r.drives(after), ...await Promise.all([main, other, second].map((t) => r.status('/api/devices/me', t)))], [false, false, 401, 401, 401], what)
      assert.deepEqual([await r.said('m1'), await r.said('m-account')], [[409, 'removed'], [409, 'removed']], what)
      assert.equal((await r.redeem(await r.code({ grant: 'owner', scope: 'code' }))).status, 403, what)
    } finally { r.cleanup() }
  }
})

test('a code for full control takes the place of a sign-in made without one, also when its computer is new to Tailscale', async () => {
  for (const silent of [false, true]) {
    const r = rig()
    try {
      const main = await r.enter('m1'), before = await r.linked()
      r.who.caller = AGAIN
      r.silent = silent
      await r.call('GET', '/api/devices/me', { token: main, addr: '100.64.0.19' }) // the app there first asks if it has one
      await answered()
      r.silent = false
      await r.withCode({ grant: 'owner' }, 'm1')
      assert.equal(await r.status('/api/devices/me', main), 401)
      await r.revoke('m1')
      assert.deepEqual([r.live(), await r.drives(before)], [[], false], `silent: ${silent}`) // the new one knows what that computer was called before
    } finally { r.cleanup() }
  }
})

test('Tailscale said nothing while a computer was new to it: it is asked again before the owner says no, and when that computer asks to come in', async () => {
  const moved = async (r: ReturnType<typeof rig>, ...tokens: string[]) => {
    r.who.caller = AGAIN; r.silent = true
    for (const token of tokens) await r.call('GET', '/api/agents', { token, addr: '100.64.0.19' })
    await answered()
  }
  let r = rig()
  try { // a sign-in with the new names only is of the same computer
    const main = await r.enter('m1')
    r.who.caller = AGAIN
    await r.enter('m-second')
    await moved(r, main)
    r.silent = false
    await r.revoke('m1')
    assert.deepEqual(r.live(), [])
  } finally { r.cleanup() }

  r = rig()
  try { // the app says no by the names it has now
    await moved(r, await r.enter('m1'))
    r.silent = false
    await r.put({ lists: { removed: [], refused: [['m-x', 'box-1.t1.ts.net', '100.64.0.19']], unsure: false } })
    assert.deepEqual(r.live(), [])
  } finally { r.cleanup() }

  r = rig()
  try { // still nothing at the Revoke
    await moved(r, await r.enter('m1'))
    await r.revoke('m1')
    r.silent = false
    assert.deepEqual(await r.said('m-account'), [409, 'removed'])
  } finally { r.cleanup() }

  r = rig()
  try { // a link made meanwhile gets its names once it is used, and is found by them at the next address
    r.silent = true
    const link = await r.linked()
    r.silent = false
    assert.equal(await r.drives(link), true)
    await answered()
    r.who.caller = { ...BOX, names: ['nB', '100.64.0.29', 'box.t1.ts.net'] }
    await r.enter('m1')
    await r.revoke('m1')
    assert.deepEqual(r.live(), [])
  } finally { r.cleanup() }
})

test('a link that nobody used between the change and the Revoke does nothing until Tailscale said whose it is, then it ends; one of another computer at that address goes on', async () => {
  const r = rig()
  try {
    await r.enter('m1')
    const before = await r.linked()
    rows(r.ctx).put({ ...rows(r.ctx).get('m1')!, expiresAt: Date.now() - 1 })
    r.who.caller = AGAIN
    await r.enter('m1')
    await r.revoke('m1')
    assert.equal(r.live().length, 1) // nothing ties the link to it yet
    assert.equal(await r.drives(before), false)
    await answered()
    assert.deepEqual([r.live(), await r.drives(before)], [[], false])

    r.who.caller = STUDIO
    const studio = await r.linked()
    r.who.caller = { ...STUDIO, names: ['nC', '100.64.0.19', 'studio.t1.ts.net'] }
    await r.drives(studio)
    await answered()
    assert.equal(await r.drives(studio), true)
  } finally { r.cleanup() }
})

test('a second sign-in without a code that is seen only after the Revoke to be of that computer ends then; one made since stays', async () => {
  const r = rig()
  try {
    const other = await r.enter('m-other')
    r.who.caller = AGAIN
    await r.enter('m1')
    await r.revoke('m1')
    assert.deepEqual(r.live(), ['m-other'])
    await r.call('GET', '/api/agents', { token: other, addr: '100.64.0.19' })
    await answered()
    assert.deepEqual([r.live(), await r.status('/api/devices/me', other)], [[], 401])
    const now = await r.withCode({ grant: 'owner' }, 'm-now')
    r.who.caller = { ...AGAIN, names: ['nB2', '100.64.0.39', 'box-1.t1.ts.net'] }
    await r.call('GET', '/api/agents', { token: now, addr: '100.64.0.39' })
    await answered()
    assert.deepEqual(r.live(), ['m-now'])
  } finally { r.cleanup() }
})

test('a link that ran out while its computer was away works again with it; not one ended on its own, nor that of a computer before it with the same name', async () => {
  const r = rig(), full = { grant: 'owner' }, away = () => { for (const d of rows(r.ctx).list()) rows(r.ctx).put({ ...d, expiresAt: Date.now() - 1 }) }
  try {
    await r.enter('m1')
    const link = await r.linked(), ended = await r.withCode({ ...full, scope: 'code' }, 'm-ended')
    await r.revoke('m-ended')
    away()
    assert.equal(await r.drives(link), false)
    r.who.caller = { ...BOX, names: ['nNew', '100.64.0.29', 'box.t1.ts.net'] }
    await r.withCode(full, 'm-new')
    assert.equal(await r.drives(link, '100.64.0.9'), false)
    r.who.caller = BOX
    await r.withCode({}, 'm-less')
    assert.equal(await r.drives(link), false)
    await r.withCode(full, 'm1')
    assert.deepEqual([await r.drives(link), await r.drives(ended)], [true, false])
  } finally { r.cleanup() }
})

test('a link ended on its own does not keep its computer from renewing a sign-in that ran out; the link stays ended, and a Revoke of the computer still counts', async () => {
  const r = rig(), link = { grant: 'owner', scope: 'code' }
  try {
    await r.enter('m1')
    const l = await r.withCode(link, 'm-link')
    await r.revoke('m-link')
    assert.deepEqual((await r.view()).revoked, [])
    rows(r.ctx).put({ ...rows(r.ctx).get('m1')!, expiresAt: Date.now() - 1 })
    assert.deepEqual((await r.view()).revoked, [])
    assert.equal((await r.redeem(await r.code(link))).status, 403) // a new link waits for the computer
    assert.equal(await r.said('m1'), 'in')
    assert.equal(await r.drives(l), false)
    await r.revoke('m1')
    assert.deepEqual([await r.said('m1'), await r.said('m2')], [[409, 'removed'], [409, 'removed']])
  } finally { r.cleanup() }
})

test('the app hears which sign-ins are for a part of this server only', async () => {
  const r = rig()
  try {
    await r.withCode({ grant: 'owner' }, 'm1'); await r.withCode({}, 'm-less'); await r.withCode({}, 'chrome-1', 'web')
    await r.withCode({ grant: 'owner', scope: 'code' }, 'm-link'); await r.withCode({ grant: 'owner', scope: 'mesh' }, 'm-server')
    const v = await r.view()
    assert.deepEqual([v.inside.map((g) => g[0]).sort(), v.parts.sort()], [['chrome-1', 'm-less', 'm-link', 'm-server', 'm1'], ['chrome-1', 'm-link', 'm-server']])
  } finally { r.cleanup() }
})

test('the update: a computer that had left by itself was not ended by the owner; the audit says which, once', async () => {
  const r = rig(), at = Date.now() - 1000
  /** A row as the version before kept it, and what that logged. */
  const old = (id: string, by: string, more: object = {}, row: object = {}) => {
    rows(r.ctx).put({ id, label: id, platform: 'linux', tokenHash: sha(id), createdAt: 1, lastSeenAt: 1, grant: 'owner', revokedAt: at, ...row })
    r.ctx.audit.log('device_revoked', undefined, { deviceId: id, by, ...more })
  }
  const ended = async () => (await r.view()).ended.map((e) => e.names[0]).sort()
  try {
    old('m-left', 'm-left', { self: true }); old('m-its', 'm-left', { cascadeFrom: 'm-left' }); old('m-unlinked', 'm-unlinked', { self: true }, { scope: 'code' })
    old('m-back', 'm-back', { self: true }); old('m-back', 'owner') // it was paired again since, and then revoked
    old('m-ended', 'owner'); old('m-under', 'owner', { cascadeFrom: 'm-ended' }); old('m-own', 'm-own'); old('m-below', 'm-own', { cascadeFrom: 'm-own' }) // Revoke pressed there
    assert.equal((await ended()).length, 7)
    devices.migrate!(r.ctx)
    assert.deepEqual(await ended(), ['m-back', 'm-below', 'm-ended', 'm-own', 'm-under'])
    assert.deepEqual((await r.view()).revoked.map((g) => g[0]).sort(), ['m-back', 'm-below', 'm-ended', 'm-its', 'm-left', 'm-own', 'm-under']) // it comes back with a code only
    assert.equal(await r.revoke('m-left'), 200)
    rows(r.ctx).put({ ...rows(r.ctx).get('m-its')!, notHere: undefined })
    devices.migrate!(r.ctx)
    assert.ok((await ended()).includes('m-its') && (await ended()).includes('m-left'))
  } finally { r.cleanup() }
})
