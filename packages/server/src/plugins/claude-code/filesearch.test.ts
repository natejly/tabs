import test from 'node:test'
import assert from 'node:assert/strict'
import { queryRegex, searchText } from './filesearch.js'

test('search options: case, whole word, regex, invalid regex', () => {
  const t = 'Foo bar\nfoobar\nfoo_1 FOO'
  assert.deepEqual(searchText('a', t, queryRegex('foo', {})).map((h) => h.line), [1, 2, 3])
  assert.deepEqual(searchText('a', t, queryRegex('foo', { matchCase: true })).map((h) => h.line), [2, 3])
  assert.deepEqual(searchText('a', t, queryRegex('foo', { word: true })).map((h) => h.line), [1, 3])
  assert.deepEqual(searchText('a', 'x.y xzy', queryRegex('x.y', {}))[0]!.ranges, [[0, 3]])
  assert.deepEqual(searchText('a', 'x.y xzy', queryRegex('x.y', { regex: true }))[0]!.ranges, [[0, 3], [4, 7]])
  assert.throws(() => queryRegex('(', { regex: true }), /Invalid regular expression/)
})
