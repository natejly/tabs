import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewText } from '../renderer/src/lib/preview'

test('previewText strips markdown and collapses whitespace', () => {
  assert.equal(previewText('# Title\n\nSome **bold** and _it_ and `code`'), 'Title Some bold and _it_ and code')
  assert.equal(previewText('See [the docs](http://x.y) ![pic](a.png) now'), 'See the docs now')
  assert.equal(previewText('- one\n* two\n1. three\n> quoted'), 'one two three quoted')
  assert.equal(previewText('```ts\nconst a = 1\n```\nafter'), 'const a = 1 after')
  assert.equal(previewText('snake_case_name   x'), 'snake_case_name x')
  assert.equal(previewText('```\nunclosed'), 'unclosed')
  assert.equal(previewText(''), '')
})
