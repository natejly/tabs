import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Section, SectionLayout, SectionsState } from '@grokbot/protocol'
import { dropOn, moveToSection, nudge, pin, railModel, removeFromSection, unpin } from '../renderer/src/lib/rail'

const ag = (id: string, sectionId?: string, extra: object = {}) => ({ id, isMain: false, sectionId, ...extra })
const sec = (id: string): Section => ({ id, name: id, color: 'blue', collapsed: false, instructions: '', createdAt: 1 })
const L = (l: Partial<SectionLayout>): SectionLayout => ({ order: [], pins: [], members: {}, ...l })
const layoutOf = (r: ReturnType<typeof dropOn>): SectionLayout | null => (r && 'layout' in r ? r.layout : null)

test('railModel: pinned first, section members ordered, hidden and main left out, open chat kept', () => {
  const agents = [{ id: 'main', isMain: true }, ag('a'), ag('b', 's'), ag('c', 's'), ag('d', undefined, { hidden: true }), ag('e')]
  const st: SectionsState = { sections: [sec('s')], layout: L({ order: ['e', 's', 'a'], pins: ['c'], members: { s: ['c', 'b'] } }) }
  const m = railModel(agents, st)
  assert.deepEqual(m.pinned, ['c'])
  assert.deepEqual(m.items.map((i) => (i.type === 'agent' ? i.id : `${i.section.id}[${i.members}]`)), ['e', 's[b]', 'a'])
  assert.ok(railModel(agents, st, 'd').items.some((i) => i.type === 'agent' && i.id === 'd'))
})

test('railModel: new Bots land at the end, deleted ids vanish, dangling sectionId is ungrouped', () => {
  const m = railModel([ag('a'), ag('n'), ag('x', 'gone')], { sections: [], layout: L({ order: ['ghost', 'a'] }) })
  assert.deepEqual(m.items.map((i) => i.type === 'agent' && i.id), ['a', 'n', 'x'])
})

test('pin, unpin, move to section, remove from section (in place)', () => {
  const l = L({ order: ['a', 's', 'z'], members: { s: ['b'] } })
  assert.deepEqual(unpin(pin(l, 'a'), 'a').pins, [])
  assert.deepEqual(pin(pin(l, 'a'), 'a').pins, ['a'])
  const m = moveToSection(l, 'a', 's')
  assert.deepEqual([m.order, m.members.s], [['s', 'z'], ['b', 'a']])
  const r = removeFromSection(l, 'b')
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

test('dropOn: pin area pins, dragging a pinned item onto the rail unpins, sections only reorder', () => {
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
