import assert from 'node:assert/strict'
import test from 'node:test'
import { nextStep, prevStep, resumeStep, wizardSteps } from '../renderer/src/components/onboarding/steps'

const all = ['welcome', 'models', 'apps', 'permissions', 'phone', 'bot', 'tour']

test('nothing detected: all seven steps in order', () => {
  assert.deepEqual(wizardSteps({}), all)
})

test('detected steps drop out; welcome and tour never do', () => {
  assert.deepEqual(wizardSteps({ models: true, google: true, permissions: true, phone: true, bot: true }), ['welcome', 'tour'])
  assert.deepEqual(wizardSteps({ models: true, phone: true }), ['welcome', 'apps', 'permissions', 'bot', 'tour'])
})

test('next and prev walk the visible list and stop at the ends', () => {
  const v = wizardSteps({ google: true })
  assert.equal(nextStep('models', v), 'permissions')
  assert.equal(prevStep('permissions', v), 'models')
  assert.equal(nextStep('tour', v), 'done')
  assert.equal(prevStep('welcome', v), null)
})

test('next and prev work from a step that left the list (satisfied while on it)', () => {
  const v = wizardSteps({ models: true })
  assert.equal(nextStep('models', v), 'apps')
  assert.equal(prevStep('models', v), 'welcome')
})

test('resume: saved step if visible, else the next visible, else the last', () => {
  assert.equal(resumeStep('apps', all as never), 'apps')
  assert.equal(resumeStep(undefined, all as never), 'welcome')
  assert.equal(resumeStep('apps', wizardSteps({ google: true })), 'permissions')
  assert.equal(resumeStep('bot', ['welcome', 'tour']), 'tour')
  assert.equal(resumeStep('tour', ['welcome', 'tour']), 'tour')
})
