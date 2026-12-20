import assert from 'node:assert/strict'
import { test } from 'node:test'
import { flipDeltas } from '../renderer/src/lib/stripMotion'

test('flipDeltas reports only tabs that moved, and ignores new ones', () => {
  const d = flipDeltas(new Map([['a', 0], ['b', 400], ['c', 800]]), new Map([['a', 0], ['b', 400.4], ['c', 600], ['n', 900]]))
  assert.deepEqual([...d], [['c', 200]])
})
