import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterPrs, mentionTail } from './mentionctx.js'

test('mentionTail names models and PRs, drops bad ids', () => {
  assert.equal(mentionTail(), '')
  const t = mentionTail(['opus', 'bad id!', 'opus'], [12, -1, 3.5])
  assert.match(t, /`opus`/); assert.doesNotMatch(t, /bad id/); assert.match(t, /#12/); assert.doesNotMatch(t, /#-1|#3\.5/)
})
test('filterPrs: digits by number prefix, words by title', () => {
  const all = [{ number: 12, title: 'Fix login' }, { number: 120, title: 'Add Docs' }]
  assert.deepEqual(filterPrs(all, '12').map((p) => p.number), [12, 120])
  assert.deepEqual(filterPrs(all, 'docs').map((p) => p.number), [120])
})
