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

test('isFinishedLine: the old raw finish line is hidden; failures and other notices are not', async () => {
  const { isFinishedLine } = await import('../renderer/src/lib/visibility')
  assert.equal(isFinishedLine('Claude Code finished "Kigo: review" (f26-Kigo \u00b7 kigo-review)\nMeasured: 1 commit'), true)
  assert.equal(isFinishedLine('Codex finished "Add route" (r1) \u2014 3 files changed. Session abc.'), true)
  assert.equal(isFinishedLine('Claude Code failed on "Add route" (r1)'), false)
  assert.equal(isFinishedLine('Started coding session "x"'), false)
})
