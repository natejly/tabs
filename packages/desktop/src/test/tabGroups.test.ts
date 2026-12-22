import assert from 'node:assert/strict'
import { test } from 'node:test'
const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
const { dropGroup, placeBeforeGroup, addToGroup, gather, moveGroup, groupOf, newGroup, placeInGroup, prune, removeFromGroup, resetTabGroups, tabGroups, ungroup, withTab } = await import('../renderer/src/lib/tabGroups')

test('tab groups: new group, join moves a tab between groups, leaving the last member drops the group, saved and reloaded', () => {
  resetTabGroups()
  const a = newGroup('bot', 't1'), b = newGroup('bot', 't2')
  assert.notEqual(tabGroups().find((g) => g.id === a)!.color, tabGroups().find((g) => g.id === b)!.color, 'the next colour is one not yet used')
  addToGroup(a, 't2')
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1', 't2']], 't2 left its old group, which emptied and vanished')
  resetTabGroups(true)
  assert.equal(groupOf(tabGroups(), 't2')?.id, a, 'persisted')
  removeFromGroup('t1'); removeFromGroup('t2')
  assert.equal(tabGroups().length, 0)
  const c = newGroup('bot', 't3'); ungroup(c)
  assert.equal(tabGroups().length, 0)
})
test('tab groups: pure helpers', () => {
  const g = { id: 'g', botId: 'b', name: '', color: 'blue' as const, collapsed: false, tabs: ['b', 'c'] }
  assert.deepEqual(placeInGroup(['a', 'b', 'c', 'd', 'e'], g, 'e'), ['a', 'b', 'c', 'e', 'd'], 'a joiner sits after the last member')
  assert.deepEqual(prune([g], new Set(['c'])).map((x) => x.tabs), [['c']])
  assert.equal(prune([g], new Set()).length, 0)
  assert.deepEqual(withTab([g, { ...g, id: 'h', tabs: ['z'] }], 'h', 'b').map((x) => x.tabs), [['c'], ['z', 'b']])
})

test('tab groups: dropping on the chip joins at the start; dropping past the last tab leaves the group', () => {
  const g = { id: 'g', botId: 'b', name: '', color: 'blue' as const, collapsed: false, tabs: ['b', 'c'] }
  assert.deepEqual(placeBeforeGroup(['a', 'b', 'c', 'd'], g, 'd'), ['a', 'd', 'b', 'c'])
  assert.equal(dropGroup([g], ['a', 'b', 'c'], 'c', true), undefined, 'trailing edge of the last member')
  assert.equal(dropGroup([g], ['a', 'b', 'c'], 'c', false), g)
  assert.equal(dropGroup([g], ['a', 'b', 'c'], 'b', true), g)
})

test('tab groups: a selection of several tabs makes, joins and leaves a group in one step', () => {
  resetTabGroups()
  const a = newGroup('bot', ['t1', 't3', 't1'])
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1', 't3']], 'every selected tab, once')
  const b = newGroup('bot', ['t3', 't4'])
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1'], ['t3', 't4']], 't3 left its old group for the new one')
  addToGroup(a, ['t4', 't5', 't1'])
  assert.deepEqual(tabGroups().map((g) => [g.id, g.tabs]), [[a, ['t1', 't4', 't5']], [b, ['t3']]])
  removeFromGroup(['t3', 't4', 'nope'])
  assert.deepEqual(tabGroups().map((g) => g.tabs), [['t1', 't5']], 'the emptied group is gone')
  assert.deepEqual(JSON.parse(mem.get('boathouse.browser.groups')!).map((g: { tabs: string[] }) => g.tabs), [['t1', 't5']], 'saved under the strip\'s key')
  removeFromGroup(['t1', 't5'])
  assert.equal(tabGroups().length, 0)
})

test('tab groups: gather pulls scattered members into one run where the first sits', () => {
  assert.deepEqual(gather(['a', 'b', 'c', 'd', 'e'], ['d', 'b']), ['a', 'b', 'd', 'c', 'e'])
  assert.deepEqual(gather(['a', 'b', 'c'], ['a', 'b']), ['a', 'b', 'c'], 'already together')
  assert.deepEqual(gather(['a', 'b'], ['z']), ['a', 'b'], 'no member in the strip')
})

test('tab groups: dragging the chip moves the whole group, and never into another group', () => {
  const g = { id: 'g', botId: 'b', name: '', color: 'blue' as const, collapsed: false, tabs: ['b', 'c'] }
  const h = { ...g, id: 'h', tabs: ['e', 'f', 'x'] }
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'x', 'y']
  assert.deepEqual(moveGroup(ids, [g, h], 'g', 'd', true), ['a', 'd', 'b', 'c', 'e', 'f', 'x', 'y'], 'after a loose tab')
  assert.deepEqual(moveGroup(ids, [g, h], 'g', 'a', false), ['b', 'c', 'a', 'd', 'e', 'f', 'x', 'y'], 'before a loose tab')
  assert.deepEqual(moveGroup(ids, [g, h], 'g', null), ['a', 'd', 'e', 'f', 'x', 'y', 'b', 'c'], 'the end of the strip')
  assert.deepEqual(moveGroup(ids, [g, h], 'g', 'e', true), ['a', 'd', 'b', 'c', 'e', 'f', 'x', 'y'], 'the first half of another group: before all of it')
  assert.deepEqual(moveGroup(ids, [g, h], 'g', 'f', true), ['a', 'd', 'e', 'f', 'x', 'b', 'c', 'y'], 'the second half: after all of it')
  assert.deepEqual(moveGroup(ids, [g, h], 'h', 'b', false), ['a', 'e', 'f', 'x', 'b', 'c', 'd', 'y'])
  assert.deepEqual(moveGroup(ids, [g, h], 'g', 'c', false), ids, 'onto one of its own tabs: nothing moves')
  assert.deepEqual(moveGroup(['b', 'a', 'c'], [g], 'g', 'c', true), ['b', 'c', 'a'], 'own tab: scattered members are pulled together')
  assert.deepEqual(moveGroup(ids, [g, h], 'nope', 'a'), ids)
})
