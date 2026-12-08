import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findMatches, replaceAll, replaceAt, step } from '../renderer/src/lib/find'

test('findMatches: case-insensitive by default, non-overlapping, empty query finds nothing', () => {
  assert.deepEqual(findMatches('Foo foo FOO', 'foo'), [{ from: 0, to: 3 }, { from: 4, to: 7 }, { from: 8, to: 11 }])
  assert.deepEqual(findMatches('Foo foo FOO', 'foo', true), [{ from: 4, to: 7 }])
  assert.deepEqual(findMatches('aaaa', 'aa'), [{ from: 0, to: 2 }, { from: 2, to: 4 }])
  assert.deepEqual(findMatches('abc', ''), [])
})

test('replace: one match, all matches (counted), and a replacement containing the query does not loop', () => {
  const t = 'one two one'
  assert.equal(replaceAt(t, findMatches(t, 'one')[1]!, 'ONE!'), 'one two ONE!')
  assert.deepEqual(replaceAll(t, 'one', 'x'), { text: 'x two x', n: 2 })
  assert.deepEqual(replaceAll('a a', 'a', 'aa'), { text: 'aa aa', n: 2 })
  assert.deepEqual(replaceAll('abc', 'z', 'y'), { text: 'abc', n: 0 })
})

test('step wraps both ways and is -1 with no matches', () => {
  assert.deepEqual([step(2, 1, 3), step(0, -1, 3), step(0, 1, 3), step(0, 1, 0)], [0, 2, 1, -1])
})
