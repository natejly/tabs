import assert from 'node:assert/strict'
import test from 'node:test'
import { appRef, parseAppRef } from '../renderer/src/plugins/claude-code/tab/appTab'
import { codeviewSession } from '../renderer/src/lib/codeNote'

test('app refs round-trip, keep colons in the view ref, and name their session', () => {
  assert.deepEqual(parseAppRef(appRef('s1', 'abc:d')), { sessionId: 's1', ref: 'abc:d' })
  assert.equal(parseAppRef('sub:s1:x'), null)
  assert.equal(parseAppRef('app:s1:'), null)
  assert.equal(codeviewSession(appRef('s1', 'r')), 's1')
})
