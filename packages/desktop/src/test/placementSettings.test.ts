import assert from 'node:assert/strict'
import { test } from 'node:test'
import { moved, rankedComputers } from '../renderer/src/plugins/claude-code/placementList'

const p = { id: 'd', name: 'Everyday', pick: 'order' as const, computers: [{ id: 'b', max: 2 }, { id: 'gone' }] }
test('the list shows the saved order first, then computers it does not name yet', () => {
  assert.deepEqual(rankedComputers(p, ['a', 'b', 'c']), [{ id: 'b', max: 2 }, { id: 'gone' }, { id: 'a' }, { id: 'c' }])
})
test('a computer moves one place, and not past an end', () => {
  assert.deepEqual(moved(['a', 'b', 'c'], 1, -1), ['b', 'a', 'c'])
  assert.deepEqual(moved(['a', 'b', 'c'], 1, 1), ['a', 'c', 'b'])
  assert.deepEqual(moved(['a', 'b'], 0, -1), ['a', 'b'])
  assert.deepEqual(moved(['a', 'b'], 1, 1), ['a', 'b'])
})
