import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Crew, CrewLayout, CrewsState } from '@boathouse/protocol'
import { dropOn, nudge, pin, railBubble, railModel, railMood, rowZone, unlistedBots, unpin } from '../renderer/src/lib/rail'

const ag = (id: string, _unused?: string, extra: object = {}) => ({ id, isMain: false, ...extra })
const sec = (id: string): Crew => ({ id, name: id, color: 'blue', collapsed: false, memberIds: [], instructions: '', threadSessionId: 't', createdAt: 1 })
const L = (l: Partial<CrewLayout>): CrewLayout => ({ order: [], pins: [], ...l })
const layoutOf = (r: ReturnType<typeof dropOn>): CrewLayout | null => (r && 'layout' in r ? r.layout : null)

const DAY = 86_400_000
const NOW = 100 * DAY
const used = (days: number, extra: object = {}) => ({ lastActiveAt: NOW - days * DAY, createdAt: 0, ...extra })
const ids = (r: ReturnType<typeof railModel>) => ({ recent: r.recent, bench: r.bench.map((b) => b.id) })

test('railModel: pinned first, crews are room tiles, main left out, crew members still listed as their own Bots', () => {
  const agents = [{ id: 'main', isMain: true }, ag('a', undefined, used(1)), ag('b', undefined, used(1)), ag('c', undefined, used(1)), ag('e', undefined, used(1))]
  const st: CrewsState = { crews: [{ ...sec('s'), memberIds: ['b', 'c', 'main'] }], layout: L({ order: ['e', 's', 'a', 'b'], pins: ['c'] }) }
  const m = railModel(agents, st, { now: NOW })
  assert.deepEqual(m.pinned, ['c'])
  assert.deepEqual(m.crews.map((t) => [t.crew.id, t.memberIds]), [['s', ['b', 'c', 'main']]])
  assert.deepEqual(m.recent, ['e', 'a', 'b']) // b is a crew member and still has its own row (c is pinned, as before)
})

test('railModel: a crew member is a normal rail row whether pinned, recent or on the Bench', () => {
  const agents = [ag('p', undefined, used(1)), ag('r', undefined, used(1)), ag('old', undefined, used(60))]
  const st: CrewsState = { crews: [{ ...sec('s'), memberIds: ['p', 'r', 'old'] }], layout: L({ order: ['s', 'p', 'r', 'old'], pins: ['p'] }) }
  const m = railModel(agents, st, { now: NOW })
  assert.deepEqual([m.pinned, m.recent, m.bench.map((b) => b.id)], [['p'], ['r'], ['old']])
  assert.deepEqual(m.crews[0]!.memberIds, ['p', 'r', 'old'])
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

test('railModel: archiving a pinned Bot releases it to the Bench', () => {
  const archived = ag('x', undefined, used(1, { archived: true }))
  const r = railModel([archived], { crews: [], layout: L({ pins: ['x'] }) }, { now: NOW })
  assert.deepEqual(ids(r), { recent: [], bench: ['x'] })
})

test('railModel: manual order wins in Recent; others follow most-recently-used first', () => {
  const agents = [ag('a', undefined, used(5)), ag('b', undefined, used(4)), ag('n1', undefined, used(3)), ag('n2', undefined, used(1))]
  const r = railModel(agents, { crews: [], layout: L({ order: ['b', 'a'] }) }, { now: NOW })
  assert.deepEqual(r.recent, ['b', 'a', 'n2', 'n1'])
})

test('railModel: deleted ids vanish', () => {
  const m = railModel([ag('a', undefined, used(1)), ag('x', undefined, used(1))], { crews: [], layout: L({ order: ['ghost', 'a'] }) }, { now: NOW })
  assert.deepEqual(m.recent, ['a', 'x'])
})

test('pin and unpin', () => {
  const l = L({ order: ['a', 's', 'z'] })
  assert.deepEqual(unpin(pin(l, 'a'), 'a').pins, [])
  assert.deepEqual(pin(pin(l, 'a'), 'a').pins, ['a'])
})

test('dropOn: reorder before/after, a Bot onto a crew joins it (copy: the Bot keeps its row), bot onto bot creates a crew', () => {
  const l = L({ order: ['a', 'b', 's', 'c'], pins: ['p'] })
  const crews = ['s']
  assert.deepEqual(layoutOf(dropOn(l, 'c', { id: 'a', zone: 'before' }, crews))!.order, ['c', 'a', 'b', 's'])
  assert.deepEqual(layoutOf(dropOn(l, 'a', { id: 'b', zone: 'after' }, crews))!.order, ['b', 'a', 's', 'c'])
  assert.deepEqual(dropOn(l, 'a', { id: 's', zone: 'into' }, crews), { addToCrew: ['s', 'a'] }) // the layout is not touched: 'a' stays on the rail
  assert.deepEqual(dropOn(l, 'a', { id: 'b', zone: 'into' }, crews), { createWith: ['b', 'a'] })
  assert.equal(dropOn(l, 'a', { id: 'a', zone: 'into' }, crews), null)
})

test('dropOn: pin area pins, dragging a pinned item onto the rail unpins, crews only reorder', () => {
  const l = L({ order: ['a', 'b', 's'], pins: ['p', 'q'] })
  const crews = ['s']
  assert.deepEqual(layoutOf(dropOn(l, 'a', { pin: true }, crews))!.pins, ['p', 'q', 'a'])
  assert.equal(dropOn(l, 'p', { pin: true }, crews), null)
  assert.deepEqual(layoutOf(dropOn(l, 'a', { id: 'p', zone: 'before' }, crews))!.pins, ['a', 'p', 'q'])
  const un = layoutOf(dropOn(l, 'p', { id: 'b', zone: 'after' }, crews))!
  assert.deepEqual([un.pins, un.order], [['q'], ['a', 'b', 'p', 's']])
  assert.deepEqual(layoutOf(dropOn(l, 's', { id: 'a', zone: 'before' }, crews))!.order, ['s', 'a', 'b'])
  assert.equal(dropOn(l, 's', { id: 'a', zone: 'into' }, crews), null)
  assert.equal(dropOn(l, 's', { pin: true }, crews), null)
  assert.equal(dropOn(l, 's', { id: 'p', zone: 'before' }, crews), null)
})

test('nudge: Alt+arrows swap within the list the item is shown in', () => {
  const l = L({ order: ['a', 'b', 's'], pins: ['p', 'q'] })
  assert.deepEqual(nudge(l, 'b', -1, 'rail').order, ['b', 'a', 's'])
  assert.deepEqual(nudge(l, 'p', 1, 'pins').pins, ['q', 'p'])
  assert.equal(nudge(l, 'a', -1, 'rail'), l)
  assert.equal(nudge(l, 'q', 1, 'pins'), l)
})

test('unlistedBots: hidden minus the open one; archived only without a Bench; hidden first', () => {
  const a = [ag('v'), ag('h', undefined, { hidden: true }), ag('o', undefined, { hidden: true }), ag('z', undefined, { archived: true, hidden: true })]
  assert.deepEqual(unlistedBots(a, 'o', false).map((x) => x.id), ['h'])
  assert.deepEqual(unlistedBots(a, 'o', true).map((x) => x.id), ['h', 'z'])
})

test('rowZone + dropOn: expanded rows reorder by half, a Bot on a crew row joins it, a crew only reorders', () => {
  const l: CrewLayout = { order: ['a', 'b', 'c', 'cr1'], pins: [] }
  const crews = ['cr1']
  assert.equal(rowZone(crews, 'a', 'c', 0.2), 'before')
  assert.equal(rowZone(crews, 'a', 'c', 0.8), 'after')
  assert.equal(rowZone(crews, 'a', 'cr1', 0.5), 'into')
  assert.equal(rowZone(crews, 'cr1', 'a', 0.9), 'after')
  const r = dropOn(l, 'a', { id: 'c', zone: rowZone(crews, 'a', 'c', 0.8) }, crews) as { layout: CrewLayout }
  assert.deepEqual(r.layout.order, ['b', 'c', 'a', 'cr1'])
  assert.deepEqual(dropOn(l, 'a', { id: 'cr1', zone: 'into' }, crews), { addToCrew: ['cr1', 'a'] })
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
