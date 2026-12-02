import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findMatches, replaceAll, replaceAt, step } from '../renderer/src/lib/find'
import { caretFor, splitBlocks } from '../renderer/src/lib/mdBlocks'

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

test('splitBlocks: paragraphs, headings, fences, lists with blank lines, tables', () => {
  const t = '# Title\nintro line\nmore\n\n```js\nlet a\n\nlet b\n```\n\n- one\n\n- two\n  - nested\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nlast'
  const parts = splitBlocks(t).map((b) => t.slice(b.from, b.to))
  assert.deepEqual(parts, ['# Title', 'intro line\nmore', '```js\nlet a\n\nlet b\n```', '- one\n\n- two\n  - nested', '| a | b |\n|---|---|\n| 1 | 2 |', 'last'])
  assert.deepEqual(splitBlocks(''), [])
  assert.deepEqual(splitBlocks('\n\n  \n'), [])
  const u = 'a\n```\nx\n```\nb'
  assert.deepEqual(splitBlocks(u).map((b) => u.slice(b.from, b.to)), ['a', '```\nx\n```\nb']) // a fence interrupts a paragraph
})

test('caretFor: finds the clicked text in the source, else a nearby snippet, else the same fraction', () => {
  assert.equal(caretFor('some **bold** text', 'bold', 2, 0.5), 9)
  assert.equal(caretFor('a [link](http://x) here', 'unrelated', 0, 0.5), 12)
  assert.equal(caretFor('abc', 'zzzzzz', 3, 2), 3)
})
