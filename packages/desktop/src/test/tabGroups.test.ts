import assert from 'node:assert/strict'
import { test } from 'node:test'
const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
const { groupColumns, dropGroup, placeBeforeGroup, addToGroup, groupOf, newGroup, placeInGroup, prune, removeFromGroup, resetTabGroups, tabGroups, ungroup, withTab } = await import('../renderer/src/lib/tabGroups')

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

test('tab groups: columns keep every member at least icon wide, the front one wider, and a collapsed group only the front one', () => {
  const m = (on = false, pinned = false, panes = 0) => ({ on, pinned, panes })
  assert.equal(groupColumns([m(), m(true), m(false, true)], false), 'max-content minmax(var(--g-min), var(--g-max)) minmax(var(--g-front-min), var(--g-front-max)) 64px')
  assert.equal(groupColumns([m(), m(true), m(false, true)], true), 'max-content minmax(0px, 0px) minmax(var(--g-front-min), var(--g-front-max)) minmax(0px, 0px)')
  assert.equal(groupColumns([m(false, false, 2), m()], true), 'max-content minmax(0px, 0px)', 'a resting split chip is not drawn, so it has no column')
  // a split chip shrinks down to its panes' own minimums, as a loose split does
  assert.equal(groupColumns([m(false, false, 2), m()], false), 'max-content minmax(calc(94px + 34px * 2), 400px) minmax(var(--g-min), var(--g-max))')
  assert.equal(groupColumns([m(true, false, 3)], true), 'max-content minmax(calc(94px + 34px * 3), 400px)')
})
