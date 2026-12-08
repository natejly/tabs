import { test } from 'node:test'
import assert from 'node:assert/strict'
import { touchKeys } from '../renderer/src/lib/keepAlive'

test('touchKeys moves a revisit to the end and evicts the oldest past max', () => {
  assert.deepEqual(touchKeys(['a', 'b'], 'a', 3), ['b', 'a'])
  assert.deepEqual(touchKeys(['a', 'b', 'c'], 'd', 3), ['b', 'c', 'd'])
  assert.deepEqual(touchKeys([], 'a', 3), ['a'])
})
