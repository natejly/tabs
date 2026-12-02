import test from 'node:test'
import assert from 'node:assert/strict'
import { PERMISSION_STEPS, autonomyOfStep, chatStep, chatStepPatch, skipPatch, needsActConfirmation, nextPermissionStep, stepOfAutonomy, AUTONOMY_LEVELS } from './index.js'

test('the scale: three labelled steps, one per autonomy level', () => {
  assert.deepEqual(PERMISSION_STEPS.map((s) => s.label), ['Ask first', 'Auto (review, then act)', 'Act on its own'])
  assert.deepEqual(PERMISSION_STEPS.map((s) => s.autonomy), ['careful', 'balanced', 'high'])
  for (const l of AUTONOMY_LEVELS) assert.equal(autonomyOfStep(stepOfAutonomy(l)), l)
})

test('cycle visits the three steps and wraps', () => {
  assert.deepEqual((['ask', 'review', 'act'] as const).map(nextPermissionStep), ['review', 'act', 'ask'])
})

test('chatStep: legacy flags read as steps, an override beats the global level', () => {
  assert.equal(chatStep(undefined, 'balanced'), 'review')
  assert.equal(chatStep({}, 'careful'), 'ask')
  assert.equal(chatStep({ autoMode: true }, 'careful'), 'ask') // the classifier flag never defines the step
  assert.equal(chatStep({ autoMode: true }, 'high'), 'act')
  assert.equal(chatStep({ skipPermissions: true, autoMode: true }, 'careful'), 'act') // legacy Skip wins
  assert.equal(chatStep({ autonomy: 'careful', autoMode: true }, 'high'), 'ask')
  assert.equal(chatStep({ autonomy: 'high' }, 'careful'), 'act')
})

test('chatStep: Auto is only shown while the reviewer is on (Normal reads as Ask first)', () => {
  assert.equal(chatStep({ autoMode: false }, 'balanced'), 'ask')
  assert.equal(chatStep({ autonomy: 'balanced', autoMode: false }, 'high'), 'ask')
  assert.equal(chatStep({ autonomy: 'balanced', autoMode: true }, 'high'), 'review')
  assert.equal(chatStep({ autoMode: false }, 'high'), 'act') // Act has no reviewer to be off
})

test('chatStepPatch drives the enforcement flags', () => {
  assert.deepEqual(chatStepPatch('ask'), { autonomy: 'careful', skipPermissions: false, autoMode: false })
  assert.deepEqual(chatStepPatch('review'), { autonomy: 'balanced', skipPermissions: false, autoMode: true })
  assert.deepEqual(chatStepPatch('act'), { autonomy: 'high', skipPermissions: false, autoMode: false }) // Act is not Skip
  assert.deepEqual(skipPatch(), { autonomy: 'high', skipPermissions: true, autoMode: false })
  for (const s of PERMISSION_STEPS) assert.equal(chatStep(chatStepPatch(s.id), 'balanced'), s.id)
})

test('only moving to Act on its own needs confirmation', () => {
  assert.equal(needsActConfirmation('ask', 'act'), true)
  assert.equal(needsActConfirmation('review', 'act'), true)
  assert.equal(needsActConfirmation('act', 'act'), false)
  assert.equal(needsActConfirmation('act', 'review'), false)
})
