import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agyStep, initialPicks, newlyDetected, stepOf } from '../renderer/src/components/onboarding/codingAgentsLogic'

test('welcome agent steps: install, sign in, paste the code, ready', () => {
  assert.equal(stepOf({ status: { state: 'not_installed' } }), 1)
  assert.equal(stepOf({ status: { state: 'signed_out' } }), 2)
  assert.equal(stepOf({ status: { state: 'signed_out' }, login: { phase: 'waiting', needsCode: true } }), 3)
  assert.equal(stepOf({ status: { state: 'signed_in' } }), 4)
})

test('welcome: Antigravity steps, detected agents not yet added, and the ticked projects', () => {
  assert.deepEqual([agyStep(false, false), agyStep(true, false), agyStep(true, true)], [1, 2, 3])
  assert.deepEqual(newlyDetected([{ id: 'gemini', name: 'Gemini CLI' }, { id: 'kiro', name: 'Kiro' }], [{ preset: 'kiro' }, {}]), [{ id: 'gemini', name: 'Gemini CLI' }])
  assert.deepEqual(initialPicks([{ path: '/a', preselected: true }, { path: '/b', preselected: false }]), ['/a'])
})
