import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stepOf } from '../renderer/src/components/onboarding/codingAgentsLogic'

test('welcome agent steps: install, sign in, paste the code, ready', () => {
  assert.equal(stepOf({ status: { state: 'not_installed' } }), 1)
  assert.equal(stepOf({ status: { state: 'signed_out' } }), 2)
  assert.equal(stepOf({ status: { state: 'signed_out' }, login: { phase: 'waiting', needsCode: true } }), 3)
  assert.equal(stepOf({ status: { state: 'signed_in' } }), 4)
})
