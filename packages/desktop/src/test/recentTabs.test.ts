import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recentList, stepRecent, visit } from '../renderer/src/lib/recentTabs'

test('visits lead with the newest and never repeat', () => {
  assert.deepEqual(visit(['a', 'b', 'c'], 'c'), ['c', 'a', 'b'])
  assert.equal(visit(Array.from({ length: 100 }, (_, i) => `t${i}`), 'x').length, 64)
})
test('the list drops closed tabs, fills with strip order, and stops at ten', () => {
  assert.deepEqual(recentList(['c', 'gone', 'a'], ['a', 'b', 'c']), ['c', 'a', 'b'])
  assert.equal(recentList([], Array.from({ length: 30 }, (_, i) => `t${i}`)).length, 10)
})
test('opening steps one from the current tab, later presses wrap both ways', () => {
  assert.equal(stepRecent(4, null, 1), 1)
  assert.equal(stepRecent(4, null, -1), 3)
  assert.equal(stepRecent(4, 3, 1), 0)
  assert.equal(stepRecent(4, 0, -1), 3)
  assert.equal(stepRecent(1, null, 1), 0)
})
