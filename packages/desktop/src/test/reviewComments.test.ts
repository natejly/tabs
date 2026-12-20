import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addReview, lineAt, removeReview, withReviews, REVIEW_MAX, type ReviewItem } from '../renderer/src/plugins/claude-code/tab/reviewComments'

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
