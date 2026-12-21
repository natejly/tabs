import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_ROW_LAYOUT, parseRowLayout } from './codeRowLayout.js'

test('row layout: empty or broken reads as the default', () => {
  assert.deepEqual(parseRowLayout(''), DEFAULT_ROW_LAYOUT)
  assert.deepEqual(parseRowLayout('{nope'), DEFAULT_ROW_LAYOUT)
})
test('row layout: an arrangement is kept, bad entries drop, left-out items hide, the title stays visible', () => {
  const l = parseRowLayout(JSON.stringify({ top: ['title:wrap', 'title', 'branch:icon', 'time'], hidden: ['title', 'status', 'x'] }))
  assert.deepEqual(l.top, ['title:wrap', 'time'])
  assert.ok(l.hidden.includes('status') && l.hidden.includes('project') && !l.hidden.includes('title'))
  assert.equal(l.bottom.length, 0)
})
