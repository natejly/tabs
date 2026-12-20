import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../../testutil.js'
import { wantsSettle } from './routinerun.js'
import type { Rec } from './store.js'

const rec = (o: Partial<Rec>) => ({ settleQuiet: true, lastText: 'NO_REPLY', result: { at: 1 }, ...o }) as Rec

test('a quiet scheduled run settles only when it said NO_REPLY and changed nothing', () => {
  assert.equal(wantsSettle(rec({})), true)
  assert.equal(wantsSettle(rec({ settleQuiet: undefined })), false)
  assert.equal(wantsSettle(rec({ lastText: 'Fixed the bug.' })), false)
  assert.equal(wantsSettle(rec({ result: { at: 1, dirty: true } })), false)
  assert.equal(wantsSettle(rec({ result: { at: 1, commitsAhead: 2 } })), false)
  assert.equal(wantsSettle(rec({ result: undefined })), false)
  assert.equal(wantsSettle(rec({ discardedAt: 5 })), false)
})
