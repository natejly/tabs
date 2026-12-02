import assert from 'node:assert/strict'
import test from 'node:test'
import { consumeComposerFocus, markComposeRequest } from '../renderer/src/lib/composeRequest'

test('a composer focus request is consumed once and expires if nobody took it', () => {
  markComposeRequest()
  assert.equal(consumeComposerFocus(), true)
  assert.equal(consumeComposerFocus(), false) // consumed
  markComposeRequest()
  assert.equal(consumeComposerFocus(Date.now() + 5000), false) // a stale request (no composer there) does not steal a later open
  assert.equal(consumeComposerFocus(), false)
})
