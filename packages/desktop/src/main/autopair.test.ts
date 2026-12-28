import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TailnetComputer } from '@tabs/protocol'
import type { DeviceProof } from '@tabs/protocol/proof'
import { AutoPair, type Answer, type AutoPairDeps } from './autopair'
import type { Entry } from './backends'
import { ownPairing, vouch, type Own, type ServingDeps } from './localserving'

const A = 'http://100.64.0.2:4000', B = 'http://100.64.0.3:4000', MIN = 60_000
const OPEN: Own = { open: true, on: true, revoked: [], inside: [], news: [] }
const c = (url: string, more: Partial<TailnetComputer> = {}): TailnetComputer => ({ name: url === A ? 'studio' : 'box', os: 'linux', online: true, url, auto: true, machineId: url === A ? 'm-a' : 'm-b', ...more })
const listed = (url: string, more: Partial<Entry> = {}): Entry => ({ id: url, name: 'n', url, token: 't', kind: 'remote', grant: 'owner', pairedAt: 0, lastUsedAt: 0, ...more })
function rig(list: TailnetComputer[] = [c(A), c(B)], answer: (x: TailnetComputer) => Answer | Promise<Answer> = () => 'paired') {
  const s = { own: OPEN as Own | undefined, backends: [] as Entry[], removed: [] as string[][], at: 0, asked: [] as string[], looked: 0, list, proof: 'proved' as DeviceProof, checks: 0, followed: [] as string[], told: 0, news: [] as string[], moved: 0 }
  const d: AutoPairDeps = {
    readdress: async () => { s.moved++; throw new Error('no answer') }, own: async () => s.own, computers: async () => { s.looked++; return s.list }, backends: () => s.backends, removed: () => s.removed, remember: (n) => { s.removed.push(n) }, now: () => s.at,
    identify: async () => {}, check: async () => { s.checks++; return s.proof }, tell: async () => { s.told++ }, cameIn: async (n) => { s.news.push(...n.map((x) => x.name)) },
    follow: async (x) => { s.followed.push(x.url); s.list = s.list.map((y) => (y.url === x.url ? { ...y, moved: undefined } : y)) },
    pair: async (x, still) => {
      if (!(await still())) return 'later'
      s.asked.push(x.name)
      const r = await answer(x)
      if (r === 'paired') { s.backends = [...s.backends.filter((b) => b.id !== x.backendId), listed(x.url, { id: x.backendId ?? x.url, token: `t${s.asked.length}`, pairedAt: s.at })]; s.list = s.list.map((y) => (y.url === x.url ? { ...y, paired: true, backendId: x.backendId ?? x.url } : y)) }
      return r
    },
  }
  return { s, d, auto: new AutoPair(d) }
}
const row = async (r: ReturnType<typeof rig>) => { const [x] = await r.auto.look(); return { paired: x!.paired, alone: x!.alone, said: x!.said, both: x!.both, removed: x!.removed, inside: x!.inside } }
const none = { paired: undefined, alone: undefined, said: undefined, both: undefined, removed: undefined, inside: undefined }

test('every own computer that is open and not in the list is paired, once', async () => {
  const { s, auto } = rig([c(A), c(B), c('http://100.64.0.4:4000', { paired: true }), c('http://100.64.0.5:4000', { auto: undefined }), { name: 'off', os: 'linux', online: false }])
  await auto.run(); await auto.run()
  assert.deepEqual(s.asked, ['studio', 'box'])
})

test('nothing is asked, not even of Tailscale, while this server is closed, its switch is off, or it does not answer', async () => {
  const { s, auto } = rig()
  for (const own of [undefined, { ...OPEN, open: false }, { ...OPEN, on: false }]) { s.own = own; await auto.run() }
  assert.deepEqual([s.asked, s.looked], [[], 0])
  s.own = { ...OPEN, open: false }
  assert.deepEqual((await auto.look()).map((x) => x.alone), ['closed', 'closed'])
  s.own = { ...OPEN, on: false }
  assert.deepEqual((await auto.look()).map((x) => x.alone), [undefined, undefined])
  s.own = OPEN
  assert.deepEqual((await auto.look()).map((x) => x.alone), ['soon', 'soon'])
})

test('turned off in the middle: the rest are not asked', async () => {
  const r = rig(undefined, () => { r.s.own = { ...OPEN, on: false }; return 'paired' })
  await r.auto.run()
  assert.deepEqual(r.s.asked, ['studio'])
})

test('one that was removed from the server here, or paired or removed since the round began, is left alone', async () => {
  const gone = rig()
  gone.s.own = { ...OPEN, revoked: [['dev', '100.64.0.2']] }
  await gone.auto.run()
  assert.deepEqual(gone.s.asked, ['box'])
  for (const change of [(s: ReturnType<typeof rig>['s']) => { s.backends.push(listed('https://other.example', { machineId: 'm-b' })) }, (s: ReturnType<typeof rig>['s']) => { s.removed.push(['100.64.0.3']) }]) {
    const r = rig(undefined, () => { change(r.s); return 'paired' })
    await r.auto.run()
    assert.deepEqual(r.s.asked, ['studio'])
  }
})

test('a refused server that never said which computer it is may be this one: only a press pairs it, and the row says why', async () => {
  const r = rig([c(A)])
  r.s.backends = [listed('https://refused.example', { noServe: true })]
  await r.auto.run()
  assert.deepEqual(r.s.asked, [])
  const { said, ...rest } = await row(r)
  assert.match(said!, /^Tabs can't tell if this is a computer you said no to.*Press Pair/)
  assert.deepEqual({ ...rest, said: undefined }, none)
  r.s.backends = [listed('https://refused.example', { noServe: true, machineId: 'm-z' })] // it is another one
  await r.auto.run()
  assert.deepEqual(r.s.asked, ['studio'])
})

test('a server opened by an older version: the owner is told, and only then does anything pair', async () => {
  const { s, auto } = rig()
  s.own = { ...OPEN, wait: true }
  assert.deepEqual((await auto.look()).map((x) => x.alone), [undefined, undefined])
  await auto.run()
  assert.deepEqual([s.told, s.asked], [1, []])
  s.own = OPEN
  await auto.run()
  assert.deepEqual([s.told, s.asked], [1, ['studio', 'box']])
})

test('the owner hears which computers came in by themselves', async () => {
  const { s, auto } = rig([])
  s.own = { ...OPEN, open: false, news: [{ id: 'm-a', name: 'studio' }] } // also when it was closed since
  await auto.run()
  assert.deepEqual(s.news, ['studio'])
})

test('the owner hears of them when the round went wrong too, and not of one that a note named meanwhile', async () => {
  const bad = rig()
  bad.s.own = { ...OPEN, news: [{ id: 'n1', name: 'studio' }] }
  bad.auto = new AutoPair({ ...bad.d, identify: async () => { throw new Error('no') } })
  await bad.auto.run()
  assert.deepEqual(bad.s.news, ['studio'])
  const waits = rig()
  waits.s.own = { ...OPEN, wait: true, news: [{ id: 'n1', name: 'studio' }] }
  await waits.auto.run()
  assert.deepEqual([waits.s.told, waits.s.news], [1, ['studio']])
  const said = rig([c(A)], () => { said.s.own = { ...OPEN, news: [{ id: 'n2', name: 'box' }] }; return 'paired' })
  said.s.own = { ...OPEN, news: [{ id: 'n1', name: 'studio' }, { id: 'n2', name: 'box' }] }
  await said.auto.run()
  assert.deepEqual(said.s.news, ['box'])
})

test('one that only has the id of another is left for the owner to press, and gets no part of that one\'s entry', async () => {
  const other = c(A, { paired: true, backendId: A, names: ['100.64.0.2', 'm-a'] }), copy = c(B, { machineId: 'm-a', names: ['100.64.0.3', 'm-a'], twin: 'studio' })
  const r = rig([copy, other])
  r.s.backends = [listed(A, { machineId: 'm-a' })]; r.s.own = { ...OPEN, inside: [['m-a', '100.64.0.2']] }
  await r.auto.run()
  assert.deepEqual([r.s.asked, r.s.checks], [[], 1]) // only the listed one is checked
  assert.deepEqual((await r.auto.look()).map((x) => [x.name, x.twin, x.alone, x.both]), [['box', 'studio', undefined, undefined], ['studio', undefined, undefined, true]])
  assert.deepEqual([r.auto.known(B), r.auto.known(A)], [{ machineId: 'm-a', apart: true }, { id: A, machineId: 'm-a' }])
  // Paired by hand since: the sign-in here is still the other one's.
  r.s.backends.push(listed(B, { machineId: 'm-a' }))
  r.s.list = [{ ...copy, twin: undefined, paired: true, backendId: B }, other]
  assert.deepEqual((await r.auto.look()).map((x) => x.both), [undefined, true])
  // It ran out there: renewed in its own entry, though another one has the same id.
  r.s.proof = 'expired'; r.s.at = 11 * MIN
  await r.auto.run()
  assert.deepEqual([r.s.asked, r.s.backends.map((b) => b.id).sort()], [['box', 'studio'], [A, B]])
})

test('a sign-in that ran out is replaced by itself; one that is not known there only by a press; one that still works never', async () => {
  const paired = () => { const r = rig([c(A, { paired: true, backendId: A })]); r.s.backends = [listed(A)]; r.s.at = 1e9; return r }
  for (const [proof, more, asked, alone] of [['expired', {}, 1, undefined], ['expired', { noServe: true }, 0, undefined], ['expired', { grant: 'device' }, 0, undefined], ['stranger', {}, 0, undefined], ['proved', {}, 0, undefined], ['silent', {}, 0, undefined]] as const) {
    const r = paired(), what = `${proof} ${JSON.stringify(more)}`
    r.s.backends = [listed(A, more)]; r.s.proof = proof
    await r.auto.run()
    assert.equal(r.s.asked.length, asked, what)
    if (asked) { r.s.proof = 'proved'; assert.deepEqual([(await row(r)).paired, r.s.backends.length, r.s.backends[0]!.id], [true, 1, A], what); continue }
    const now = await row(r), lost = proof === 'expired' || proof === 'stranger'
    assert.deepEqual([now.paired, now.alone], [lost ? undefined : true, alone], what)
    if (lost) assert.match(now.said!, /Press Pair to connect it again/, what)
  }
  const off = paired()
  off.s.own = { ...OPEN, on: false }; off.s.proof = 'expired'
  await off.auto.run()
  assert.deepEqual(off.s.asked, [])
})

test('one that says it removed this computer is not shown as paired, and is not asked', async () => {
  const r = rig([c(A, { paired: true, backendId: A })])
  r.s.backends = [listed(A)]; r.s.proof = 'revoked'; r.s.own = { ...OPEN, inside: [['m-a']] }
  await r.auto.run()
  assert.deepEqual([r.s.asked, await row(r)], [[], { ...none, removed: true, inside: 'm-a' }])
})

test('a paired computer at a new address: the list follows once it proved itself, and is asked about it every ten minutes, not every look', async () => {
  const r = rig([c(A, { paired: true, backendId: 'x', moved: true })])
  r.s.backends = [listed('http://100.64.0.9:4000', { id: 'x' })]; r.s.proof = 'stranger'
  assert.match((await row(r)).said!, /Press Pair/)
  assert.deepEqual(r.s.followed, [])
  await r.auto.run(); await r.auto.look()
  assert.equal(r.s.checks, 1)
  r.s.at = 11 * MIN; r.s.proof = 'proved'
  assert.equal((await row(r)).paired, true)
  assert.deepEqual([r.s.checks, r.s.followed], [2, [A]])
})

test('the owner looks at the page: what a paired one said a while ago is asked again, also where the switch is off; a Tabs from before the proof stays paired', async () => {
  const r = rig([c(A, { paired: true, backendId: A, auto: undefined, machineId: undefined })])
  r.s.backends = [listed(A)]; r.s.at = 4 * MIN
  assert.deepEqual(await row(r), { ...none, paired: true })
  r.s.proof = 'revoked'
  assert.equal((await row(r)).paired, true) // asked a moment ago
  r.s.at += 6000
  assert.deepEqual(await row(r), { ...none, removed: true })
  r.s.proof = 'stranger'; r.s.at += 6000
  assert.deepEqual(await row(r), { ...none, paired: true })
  r.s.proof = 'expired'; r.auto.recheck()
  assert.equal((await row(r)).alone, undefined) // it lets nobody in without a code
  await r.auto.run()
  assert.deepEqual(r.s.asked, [])
})

test('paired one way: the other direction is expected for a few minutes, then offered', async () => {
  const r = rig([c(A, { paired: true, backendId: A })])
  r.s.backends = [listed(A)]
  assert.equal((await row(r)).alone, 'soon')
  r.s.at = 4 * MIN
  assert.deepEqual(await row(r), { ...none, paired: true })
  r.s.own = { ...OPEN, inside: [['dev', '100.64.0.2']] }
  assert.deepEqual(await row(r), { ...none, paired: true, both: true })
  r.s.at = 0; r.s.own = { ...OPEN, revoked: [['dev', '100.64.0.2']] }
  assert.deepEqual(await row(r), { ...none, paired: true }) // the owner ended that direction here: it does not come by itself
  for (const own of [{ ...OPEN, on: false }, { ...OPEN, open: false }]) { r.s.at = 0; r.s.own = own; assert.equal((await row(r)).alone, undefined) }
})

test('a sign-in for a part of this server is not the other direction, and one that also has a whole one is', async () => {
  const r = rig([c(A, { paired: true, backendId: A })]), link = ['link', '100.64.0.2']
  r.s.backends = [listed(A)]; r.s.at = 4 * MIN; r.s.own = { ...OPEN, inside: [link], parts: ['link'] }
  assert.deepEqual(await row(r), { ...none, paired: true })
  r.s.own = { ...r.s.own, inside: [link, ['m-a', '100.64.0.2']] }
  assert.deepEqual(await row(r), { ...none, paired: true, both: true })
  r.s.own = { ...r.s.own, inside: [link] }; r.s.backends = [listed(A, { noServe: true })]
  assert.deepEqual(await row(r), { ...none, paired: true, inside: 'link', said: 'This computer can use it. It may not run commands directly here, as you chose, but it has a sign-in for part of this computer, such as coding sessions.' })
})

test('a sign-in that ran out at a computer that is kept out here waits for a press, and the row does not say that it comes by itself', async () => {
  const r = rig([c(A, { paired: true, backendId: A })])
  r.s.backends = [listed(A)]; r.s.proof = 'expired'; r.s.own = { ...OPEN, revoked: [['m-a', '100.64.0.2']] }
  await r.auto.run()
  const { said, ...rest } = await row(r)
  assert.match(said!, /Press Pair to connect it again/)
  assert.deepEqual([r.s.asked, { ...rest, said: undefined }], [[], none])
})

test('no direction is promised that does not follow by itself: one from a join link, and one whose owner is asked first', async () => {
  const r = rig([c(A, { paired: true, backendId: 'x' })])
  r.s.backends = [listed(A, { id: 'x', oneWay: true })]
  assert.deepEqual(await row(r), { ...none, paired: true })
  r.s.own = { ...OPEN, inside: [['m-a', '100.64.0.2']] }
  assert.deepEqual(await row(r), { ...none, paired: true, both: true })
})

test('one whose server may run nothing here says why, and is never shown as paired both ways', async () => {
  const r = rig([c(A, { paired: true, backendId: 'x' })]), said = async (more: Partial<Entry>, inside: string[][] = []) => {
    r.s.backends = [listed(A, { id: 'x', noServe: true, ...more })]
    r.s.own = { ...OPEN, inside }
    const x = await row(r)
    assert.deepEqual([x.paired, x.both, x.alone], [true, undefined, undefined])
    return [x.said, x.inside]
  }
  const link = [['link', '100.64.0.2']]
  assert.deepEqual(await said({ ended: true }), ['This computer can use it. Its access here was ended, so it can neither use this computer nor run anything here.', undefined])
  assert.deepEqual(await said({ ended: true }, link), ['This computer can use it. Its access here was ended and it can run no commands here, but it still has a sign-in for part of this computer, such as coding sessions.', 'link'])
  assert.deepEqual(await said({}), ['This computer can use it. It may not run anything here, as you chose.', undefined])
  assert.deepEqual(await said({}, link), ['Each can use the other\'s server, but it may not run commands directly here, as you chose.', undefined])
})

test('each round keeps this server at its Tailscale address, also with the switch off, and goes on when that fails', async () => {
  const { s, auto } = rig()
  await auto.run()
  assert.deepEqual([s.moved, s.asked.length], [1, 2])
  s.own = { ...OPEN, on: false }
  await auto.run()
  assert.equal(s.moved, 2)
})

test('one that gives another one\'s address as its own id is not taken for that one', async () => {
  const r = rig([c(A, { paired: true, backendId: 'x', machineId: '100.64.0.3', names: ['100.64.0.2'] }), c(B, { paired: true, backendId: 'y', names: ['100.64.0.3'] })])
  r.s.backends = [listed(A, { id: 'x', machineId: '100.64.0.3' }), listed(B, { id: 'y', machineId: 'm-b' })]
  r.s.own = { ...OPEN, inside: [['m-b', '100.64.0.3']] }
  assert.deepEqual((await r.auto.look()).map((x) => [x.name, x.both]), [['studio', undefined], ['box', true]])
})

test('one taken off the list that can still use this computer says so', async () => {
  const r = rig([c(A, { removed: true })])
  r.s.own = { ...OPEN, inside: [['dev-1', 'm-a']] }
  assert.deepEqual(await row(r), { ...none, removed: true, inside: 'dev-1' })
})

test('a no is not asked again every minute, says why meanwhile, and a change here asks anew', async () => {
  const { s, auto } = rig([c(A)], () => ({ error: 'Not now.' }))
  const times: number[] = []
  for (let m = 0; m < 120; m++) { s.at = m * 60_000; const n = s.asked.length; await auto.run(); if (s.asked.length > n) times.push(m) }
  assert.deepEqual(times, [0, 1, 6, 21, 81])
  assert.deepEqual((await auto.look()).map((x) => [x.alone, x.said]), [[undefined, 'Not now.']])
  await auto.now()
  assert.equal(s.asked.length, 6)
  assert.deepEqual(s.removed, [])
})

test('one that removed this computer is remembered by the address that said so, not by the id it gave', async () => {
  const { s, auto } = rig([c(A)], () => ({ error: 'Removed.', removed: true }))
  await auto.run()
  assert.deepEqual(s.removed, [['100.64.0.2']])
  s.own = { ...OPEN, revoked: s.removed }
  s.at = 1e12
  await auto.now()
  assert.equal(s.asked.length, 1)
})

test('a change while a round runs goes round once more; two calls never run side by side', async () => {
  let open!: () => void
  const gate = new Promise<void>((r) => { open = r }), { s, auto } = rig([c(A)], async () => { await gate; return 'paired' as const })
  const first = auto.run(), second = auto.run()
  s.list.push(c(B))
  open()
  await Promise.all([first, second])
  assert.deepEqual(s.asked, ['studio', 'box'])
})

test('this server\'s own word: open only at the port the others look at, and it is told whom to keep out when that changed', async () => {
  const seen: { m: string; path: string; body?: unknown }[] = [], there = { removed: [['m-a']], refused: [], unsure: false }
  let more: object = {} // an older server has no `ended`
  const d = (localUrl = 'http://localhost:4000'): ServingDeps => ({
    localUrl, localToken: () => 'owner', tailscaleIp: async () => { throw new Error('not asked') }, reachable: async () => true,
    fetch: (async (u: string, init: RequestInit) => {
      const { pathname: path } = new URL(u)
      seen.push({ m: init.method!, path, ...(init.body ? { body: JSON.parse(init.body as string) } : {}) })
      return Response.json(path === '/api/bind' ? { hosts: ['127.0.0.1', '100.64.0.1'], tailnetIp: '100.64.0.1' } : path.endsWith('/vouch') ? { nonce: 'n' } : { on: true, lists: there, ...more, revoked: [['m-x']], inside: [['m-y']], news: [] })
    }) as unknown as typeof fetch,
  })
  assert.deepEqual(await ownPairing(d(), (l) => l), { open: true, on: true, revoked: [['m-x']], inside: [['m-y']], news: [] })
  assert.ok(seen.every((x) => x.m === 'GET'))
  more = { ended: [{ names: ['m-x'], at: 5 }] }
  assert.deepEqual((await ownPairing(d(), (l) => l))?.ended, [{ names: ['m-x'], at: 5 }])
  more = { parts: ['m-y'] }
  assert.deepEqual((await ownPairing(d(), (l) => l))?.parts, ['m-y'])
  await ownPairing(d(), (l) => ({ ...l, refused: [['m-b']] }))
  assert.deepEqual(seen.at(-1), { m: 'PUT', path: '/api/devices/pair/tailnet', body: { lists: { removed: [['m-a']], refused: [['m-b']], unsure: false } } })
  assert.equal((await ownPairing(d('http://localhost:4100'), (l) => l))?.open, false)
  assert.equal(await ownPairing({ ...d(), fetch: (async () => { throw new Error('down') }) as unknown as typeof fetch }, (l) => l), undefined)
  assert.deepEqual(await vouch(d(), A, 'm-1'), { nonce: 'n' })
  assert.deepEqual(seen.at(-1), { m: 'POST', path: '/api/devices/pair/vouch', body: { url: A, machineId: 'm-1' } })
})
