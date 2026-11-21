import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noticeBlock } from '../renderer/src/lib/visibility'

test('noticeBlock: a short one-line notice keeps the divider look', () => {
  assert.equal(noticeBlock('New conversation'), null)
  assert.equal(noticeBlock('x'.repeat(200)), null)
})

test('noticeBlock: a multi-line notice splits header from body at the first newline', () => {
  assert.deepEqual(noticeBlock('Session "A" finished its turn.\nline one\nline two'), { head: 'Session "A" finished its turn.', body: 'line one\nline two' })
})

test('noticeBlock: a long single line gets a short header and the whole text as the body', () => {
  const b = noticeBlock('w'.repeat(500))!
  assert.equal(b.body.length, 500)
  assert.ok(b.head.length <= 121)
})
