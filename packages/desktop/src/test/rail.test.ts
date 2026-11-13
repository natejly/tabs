import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Crew, CrewLayout, CrewsState } from '@boathouse/protocol'
import { crewsForRail, dropOn, moveToCrew, nudge, pin, railBubble, railModel, railMood, railSections, removeFromCrew, rowZone, unlistedBots, unpin, wideRail, type RailSection } from '../renderer/src/lib/rail'

const ag = (id: string, homeCrewId?: string, extra: object = {}) => ({ id, isMain: false, homeCrewId, ...extra })
const sec = (id: string): Crew => ({ id, name: id, color: 'blue', collapsed: false, memberIds: [], instructions: '', threadSessionId: 't', createdAt: 1, leadId: '', style: 'one-voice', discussRounds: 2, participation: {} })
const L = (l: Partial<CrewLayout>): CrewLayout => ({ order: [], pins: [], members: {}, ...l })
const layoutOf = (r: ReturnType<typeof dropOn>): CrewLayout | null => (r && 'layout' in r ? r.layout : null)

const DAY = 86_400_000
const NOW = 100 * DAY
const used = (days: number, extra: object = {}) => ({ lastActiveAt: NOW - days * DAY, createdAt: 0, ...extra })
const ids = (r: ReturnType<typeof railModel>) => ({ recent: r.recent, bench: r.bench.map((b) => b.id) })

test('railModel: pinned first, crew homes, main left out, grouped Bots not listed separately', () => {
  const agents = [{ id: 'main', isMain: true }, ag('a', undefined, used(1)), ag('b', 's', used(1)), ag('c', 's', used(1)), ag('e', undefined, used(1))]
  const st: CrewsState = { crews: [{ ...sec('s'), memberIds: ['b', 'c', 'main'] }], layout: L({ order: ['e', 's', 'a'], pins: ['c'], members: { s: ['c', 'b'] } }) }
  const m = railModel(agents, st, { now: NOW })
  assert.deepEqual(m.pinned, ['c'])
  assert.deepEqual(m.crews.map((t) => [t.crew.id, t.homeMembers, t.memberIds]), [['s', ['c', 'b'], ['b', 'c', 'main']]])
  assert.deepEqual(m.recent, ['e', 'a'])
})

test('railModel: Recent vs Bench boundaries (6/8/29/31 days)', () => {
  const agents = [6, 8, 29, 31].map((d) => ag(`d${d}`, undefined, used(d)))
  const r = railModel(agents, { crews: [], layout: L({}) }, { now: NOW })
  assert.deepEqual(ids(r), { recent: ['d6', 'd8', 'd29'], bench: ['d31'] })
})

test('railModel: open, pinned, waiting, unread Bots never drop to the Bench; created recently counts as used', () => {
  const agents = [
    ag('open', undefined, used(60)), ag('pin', undefined, used(60)), ag('wait', undefined, used(60, { status: 'waiting' })),
    ag('unr', undefined, used(60)), ag('fresh', undefined, { lastActiveAt: undefined, createdAt: NOW - 2 * DAY }), ag('old', undefined, used(60)),
  ]
  const r = railModel(agents, { crews: [], layout: L({ pins: ['pin'] }) }, { now: NOW, keep: 'open', unread: new Set(['unr']) })
  assert.deepEqual(r.pinned, ['pin'])
  assert.deepEqual(ids(r), { recent: ['fresh', 'open', 'wait', 'unr'], bench: ['old'] })
})

test('railModel: archived always on the Bench (even if used), hidden stays out unless open', () => {
  const agents = [ag('x', undefined, used(1, { archived: true })), ag('h', undefined, used(1, { hidden: true })), ag('ok', undefined, used(1))]
  const st: CrewsState = { crews: [], layout: L({}) }
  const r = railModel(agents, st, { now: NOW })
  assert.deepEqual(ids(r), { recent: ['ok'], bench: ['x'] })
  assert.equal(r.bench[0]!.archived, true)
  assert.deepEqual(railModel(agents, st, { now: NOW, keep: 'h' }).recent, ['h', 'ok'])
})

test('railModel: manual order wins in Recent; others follow most-recently-used first', () => {
  const agents = [ag('a', undefined, used(5)), ag('b', undefined, used(4)), ag('n1', undefined, used(3)), ag('n2', undefined, used(1))]
  const r = railModel(agents, { crews: [], layout: L({ order: ['b', 'a'] }) }, { now: NOW })
  assert.deepEqual(r.recent, ['b', 'a', 'n2', 'n1'])
})

test('railModel: deleted ids vanish, dangling homeCrewId is ungrouped', () => {
  const m = railModel([ag('a', undefined, used(1)), ag('x', 'gone', used(1))], { crews: [], layout: L({ order: ['ghost', 'a'] }) }, { now: NOW })
  assert.deepEqual(m.recent, ['a', 'x'])
})

test('pin, unpin, move to section, remove from section (in place)', () => {
  const l = L({ order: ['a', 's', 'z'], members: { s: ['b'] } })
  assert.deepEqual(unpin(pin(l, 'a'), 'a').pins, [])
  assert.deepEqual(pin(pin(l, 'a'), 'a').pins, ['a'])
  const m = moveToCrew(l, 'a', 's')
  assert.deepEqual([m.order, m.members.s], [['s', 'z'], ['b', 'a']])
  const r = removeFromCrew(l, 'b')
  assert.deepEqual([r.order, r.members.s], [['a', 's', 'b', 'z'], []])
})

test('dropOn: reorder before/after, into a section, bot onto bot creates a section', () => {
  const l = L({ order: ['a', 'b', 's', 'c'], pins: ['p'], members: { s: ['x', 'y'] } })
  assert.deepEqual(layoutOf(dropOn(l, 'c', { id: 'a', zone: 'before' }))!.order, ['c', 'a', 'b', 's'])
  assert.deepEqual(layoutOf(dropOn(l, 'a', { id: 'b', zone: 'after' }))!.order, ['b', 'a', 's', 'c'])
  const into = layoutOf(dropOn(l, 'a', { id: 's', zone: 'into' }))!
  assert.deepEqual([into.order, into.members.s], [['b', 's', 'c'], ['x', 'y', 'a']])
  assert.deepEqual(dropOn(l, 'a', { id: 'b', zone: 'into' }), { createWith: ['b', 'a'] })
  assert.equal(dropOn(l, 'a', { id: 'a', zone: 'into' }), null)
  // from a section out onto the rail, and within a section
  const out = layoutOf(dropOn(l, 'x', { id: 'c', zone: 'before' }))!
  assert.deepEqual([out.order, out.members.s], [['a', 'b', 's', 'x', 'c'], ['y']])
  assert.deepEqual(layoutOf(dropOn(l, 'y', { id: 'x', zone: 'before' }))!.members.s, ['y', 'x'])
  // dropping on a section member inserts into that section
  assert.deepEqual(layoutOf(dropOn(l, 'a', { id: 'y', zone: 'into' }))!.members.s, ['x', 'a', 'y'])
})

test('dropOn: pin area pins, dragging a pinned item onto the rail unpins, crews only reorder', () => {
  const l = L({ order: ['a', 'b', 's'], pins: ['p', 'q'], members: { s: ['x'] } })
  assert.deepEqual(layoutOf(dropOn(l, 'a', { pin: true }))!.pins, ['p', 'q', 'a'])
  assert.equal(dropOn(l, 'p', { pin: true }), null)
  assert.deepEqual(layoutOf(dropOn(l, 'a', { id: 'p', zone: 'before' }))!.pins, ['a', 'p', 'q'])
  const un = layoutOf(dropOn(l, 'p', { id: 'b', zone: 'after' }))!
  assert.deepEqual([un.pins, un.order], [['q'], ['a', 'b', 'p', 's']])
  assert.deepEqual(layoutOf(dropOn(l, 's', { id: 'a', zone: 'before' }))!.order, ['s', 'a', 'b'])
  assert.equal(dropOn(l, 's', { id: 'a', zone: 'into' }), null)
  assert.equal(dropOn(l, 's', { pin: true }), null)
  assert.equal(dropOn(l, 's', { id: 'p', zone: 'before' }), null)
})

test('nudge: Alt+arrows swap within the list the item is shown in', () => {
  const l = L({ order: ['a', 'b', 's'], pins: ['p', 'q'], members: { s: ['x', 'y'] } })
  assert.deepEqual(nudge(l, 'b', -1, 'rail').order, ['b', 'a', 's'])
  assert.deepEqual(nudge(l, 'y', -1, 'rail').members.s, ['y', 'x'])
  assert.deepEqual(nudge(l, 'p', 1, 'pins').pins, ['q', 'p'])
  assert.equal(nudge(l, 'a', -1, 'rail'), l)
  assert.equal(nudge(l, 'q', 1, 'pins'), l)
})

test('railSections: crews in layout order, then Unassigned; archived/hidden dropped, no dupes', () => {
  const agents = [ag('a', 's', used(1)), ag('b', 't', used(1)), ag('p', 's', used(1)), ag('x', undefined, used(1)), ag('h', undefined, used(1, { hidden: true })), ag('z', 's', used(1, { archived: true })), ag('q', undefined, used(1))]
  const st: CrewsState = { crews: [sec('s'), sec('t')], layout: L({ order: ['t', 's', 'x', 'q'], pins: ['p', 'q'], members: { s: ['a', 'p', 'z'], t: ['b'] } }) }
  const m = railModel(agents, st, { now: NOW })
  const s = railSections(m, agents)
  assert.deepEqual(s.map((x) => [x.crew?.id ?? null, x.ids]), [['t', ['b']], ['s', ['a', 'p']], [null, ['q', 'x']]])
  assert.deepEqual(railSections(railModel(agents, st, { now: NOW, keep: 'h' }), agents, 'h').at(-1)!.ids.sort(), ['h', 'q', 'x'])
  assert.deepEqual(railSections(railModel([ag('a', 's', used(1))], { crews: [sec('s')], layout: L({ order: ['s'], members: { s: ['a'] } }) }, { now: NOW }), [ag('a', 's')]).map((x) => x.crew?.id), ['s'])
})

test('unlistedBots: hidden minus the open one; archived only without a Bench; hidden first', () => {
  const a = [ag('v'), ag('h', undefined, { hidden: true }), ag('o', undefined, { hidden: true }), ag('z', undefined, { archived: true, hidden: true })]
  assert.deepEqual(unlistedBots(a, 'o', false).map((x) => x.id), ['h'])
  assert.deepEqual(unlistedBots(a, 'o', true).map((x) => x.id), ['h', 'z'])
})

test('wideRail: an expanded sidebar keeps each crew as one grouped row, never its member rows', () => {
  const crew = { id: 'cr1', name: 'Recruiting' } as unknown as NonNullable<RailSection['crew']>
  const secs: RailSection[] = [{ crew, ids: ['a', 'b'] }, { crew: null, ids: ['c', 'd'] }]
  const w = wideRail(secs)
  assert.deepEqual(w.crews.map((c) => c.id), ['cr1'])
  assert.deepEqual(w.chats, ['c', 'd'])
  assert.ok(!w.chats.includes('a') && !w.chats.includes('b'))
})

test('rowZone + dropOn: expanded rows reorder by half, a Bot on a crew row joins it, a crew only reorders', () => {
  const l: CrewLayout = { order: ['a', 'b', 'c', 'cr1'], pins: [], members: { cr1: [] } }
  assert.equal(rowZone(l, 'a', 'c', 0.2), 'before')
  assert.equal(rowZone(l, 'a', 'c', 0.8), 'after')
  assert.equal(rowZone(l, 'a', 'cr1', 0.5), 'into')
  assert.equal(rowZone(l, 'cr1', 'a', 0.9), 'after')
  const r = dropOn(l, 'a', { id: 'c', zone: rowZone(l, 'a', 'c', 0.8) }) as { layout: CrewLayout }
  assert.deepEqual(r.layout.order, ['b', 'c', 'a', 'cr1'])
  const j = dropOn(l, 'a', { id: 'cr1', zone: 'into' }) as { layout: CrewLayout }
  assert.deepEqual(j.layout.members.cr1, ['a'])
})

test('crewsForRail: plain mode drops crews so crew members stay listed as ordinary Bots', () => {
  const agents = [ag('a', 's', used(1)), ag('b', 's', used(1)), ag('e', undefined, used(1))]
  const st: CrewsState = { crews: [{ ...sec('s'), memberIds: ['a', 'b'] }], layout: L({ order: ['e', 's'], members: { s: ['a', 'b'] } }) }
  assert.strictEqual(crewsForRail(st, true), st)
  const plain = crewsForRail(st, false)
  assert.deepEqual(plain.crews, [])
  const m = railModel(agents, plain, { now: NOW })
  assert.deepEqual(m.crews, [])
  assert.deepEqual([...m.recent].sort(), ['a', 'b', 'e'])
  assert.deepEqual(wideRail(railSections(m, agents)).crews, [])
})

test('railMood: status is the mood; error and approval beat idle, sleepy for hidden/archived', () => {
  assert.equal(railMood({ status: 'idle' }, false), 'idle')
  assert.equal(railMood({ status: 'idle' }, true), 'error')
  assert.equal(railMood({ status: 'waiting' }, false), 'approval')
  assert.equal(railMood({ status: 'working' }, false), 'working')
  assert.equal(railMood({ status: 'thinking' }, false), 'thinking')
  assert.equal(railMood({ status: 'idle', archived: true }, false), 'sleeping')
  assert.equal(railMood({ status: 'working', hidden: true }, false), 'working')
})

test('railBubble: pending approvals as a count, else a dot for unread, else nothing', () => {
  assert.deepEqual(railBubble({ status: 'waiting' }, 2, true), { n: 2 })
  assert.deepEqual(railBubble({ status: 'waiting' }, undefined, false), { n: 1 })
  assert.equal(railBubble({ status: 'idle' }, undefined, true), 'dot')
  assert.equal(railBubble({ status: 'idle' }, 0, false), null)
})
