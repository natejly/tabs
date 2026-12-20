import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../../testutil.js' // first, then the plugin: the other claude-code tests load in this order (import cycle)
import './index.js'
import { diffSnap, snapOf, type PrSnap } from './prwatch.js'
import { tailOf } from './prtools.js'

const base: PrSnap = { state: 'open', checks: 'pending', conflict: false, comments: 1, reviews: 0 }

test('a first read is a baseline, a later one wakes only for what changed', () => {
  assert.deepEqual(diffSnap(undefined, base).events, [])
  assert.deepEqual(diffSnap(base, base).events, [])
  assert.deepEqual(diffSnap(base, { ...base, checks: 'failed' }).events, ['a check failed'])
  assert.deepEqual(diffSnap(base, { ...base, checks: 'passed' }).events, ['the checks passed'])
  assert.deepEqual(diffSnap({ ...base, checks: 'none' }, { ...base, checks: 'passed' }).events, [])
  assert.deepEqual(diffSnap(base, { ...base, conflict: true }).events, ['the branch now conflicts with its base'])
})
test('comments and reviews are comment-only wakes; merge ends watching', () => {
  const d = diffSnap(base, { ...base, comments: 3, reviews: 1, decision: 'CHANGES_REQUESTED' })
  assert.equal(d.commentOnly, true)
  assert.deepEqual(d.events, ['2 new comments', '1 new review (changes requested)'])
  assert.equal(diffSnap(base, { ...base, checks: 'failed', comments: 2 }).commentOnly, false)
  const m = diffSnap(base, { ...base, state: 'merged' })
  assert.equal(m.stop, 'merged')
})
test('snapOf maps gh json; tailOf keeps the end, trims lines and hides secrets', () => {
  const s = snapOf({ state: 'OPEN', mergeable: 'CONFLICTING', headRefOid: 'abc', comments: [{}, {}], reviews: [], statusCheckRollup: [{ conclusion: 'FAILURE' }] })
  assert.deepEqual(s, { state: 'open', head: 'abc', checks: 'failed', conflict: true, comments: 2, reviews: 0 })
  const t = tailOf(Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n') + '\n' + 'x'.repeat(900), 5)
  const lines = t.split('\n')
  assert.match(lines[0]!, /earlier lines left out/)
  assert.equal(lines.length, 6)
  assert.ok(lines.at(-1)!.length < 410)
})
