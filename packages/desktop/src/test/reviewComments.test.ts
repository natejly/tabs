import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addReview, covers, lineAt, noteReview, removeReview, undoReview, withReviews, REVIEW_MAX, type ReviewItem } from '../renderer/src/plugins/claude-code/tab/reviewComments'

const it = (o: Partial<ReviewItem>): ReviewItem => ({ id: 'x', kind: 'comment', excerpt: 'a', ...o })

test('comments become file:line context ahead of the words', () => {
  const m = withReviews('fix these', [it({ path: 'a.ts', start: 3, end: 5, excerpt: 'x\ny', comment: 'rename' }), it({ kind: 'quote', path: 'b.ts', start: 7, end: 7, old: true, excerpt: 'z' })])
  assert.equal(m, 'Comment on a.ts:3-5:\n```\nx\ny\n```\nrename\n\nQuote on b.ts:7 (before the change):\n```\nz\n```\n\nfix these')
  assert.equal(withReviews('hi', []), 'hi')
  assert.match(withReviews('', [it({ excerpt: '```js\n1\n```' })]), /^Comment on a reply:\n````\n/) // a longer fence than the excerpt holds
})

test('line from offset, and the per-message cap', () => {
  assert.equal(lineAt('a\nb\nc', 0), 1); assert.equal(lineAt('a\nb\nc', 4), 3)
  let ok = 0
  for (let i = 0; i < REVIEW_MAX + 5; i++) if (addReview('s', { kind: 'quote', excerpt: 'q' })) ok++
  assert.equal(ok, REVIEW_MAX)
  removeReview('s')
  assert.equal(addReview('s', { kind: 'quote', excerpt: 'q' }), true)
})

test('reply chips name the response by its opening; terminal output and side chats say where they came from', () => {
  const m = withReviews('', [it({ kind: 'reply', msg: '4', excerpt: 'Sure,\n  here is   the plan' }), it({ kind: 'terminal', excerpt: 'FAIL a.test' }), it({ kind: 'quote', excerpt: 'q', from: 's1', fromTitle: 'Main work' })])
  assert.match(m, /^Replying to your earlier response, which began:\n> Sure, here is the plan\n\nTerminal output:\n```\nFAIL a.test\n```\n\nSide chat: this branches off the session "Main work"/)
})

test('a removed chip comes back with Undo, a note edits it, and gutter marks follow the lines', () => {
  const sid = 'u'
  removeReview(sid)
  addReview(sid, { kind: 'quote', path: 'a.ts', start: 3, end: 5, excerpt: 'x' })
  assert.equal(undoReview(sid), false)
  assert.equal(covers([it({ path: 'a.ts', start: 3, end: 5 })], 'a.ts', 4, false), true)
  assert.equal(covers([it({ path: 'a.ts', start: 3, end: 5 })], 'a.ts', 4, true), false) // a removed line is numbered in the old file
  assert.equal(covers([it({ path: 'b.ts', start: 3 })], 'a.ts', 3, false), false)
  removeReview(sid)
  assert.equal(undoReview(sid), true)
  noteReview(sid, 'nope', 'ignored')
  assert.equal(undoReview(sid), false)
})
