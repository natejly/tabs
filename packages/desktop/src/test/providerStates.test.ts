import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ClaudePlanStatus } from '@boathouse/protocol'
import { billingShown, chatgptState, CHATGPT_PENDING, keyState, KEY_FROM_ENV, KEY_FROM_ENV_DEV } from '../renderer/src/lib/providerStates'
import { claudeState } from '../renderer/src/plugins/claude-plan/state'

const gpt = (status: string, sharing: boolean, email?: string) => ({ status, sharing, ...(email ? { email } : {}) })

test('ChatGPT plan: every state has one badge and the right button', () => {
  const on = chatgptState(gpt('connected', true, 'a@b.co'), false)
  assert.deepEqual([on.badge.text, on.primary, on.secondary, on.line], ['Connected', null, 'Sign out', 'Signed in as a@b.co'])
  const off = chatgptState(gpt('disconnected', false), false)
  assert.deepEqual([off.badge.text, off.primary, off.secondary], ['Not connected', 'Sign in with ChatGPT', null])
  const exp = chatgptState(gpt('reauth_required', false), false)
  assert.deepEqual([exp.badge.text, exp.badge.cls, exp.primary], ['Sign-in expired', 'bad', 'Sign in again'])
  const att = chatgptState(gpt('connected', false, 'a@b.co'), false)
  assert.deepEqual([att.badge.text, att.primary, att.secondary], ['Needs attention', 'Sign in again', 'Sign out'])
  assert.match(att.line!, /has not allowed Boathouse to use your plan/)
  assert.equal(chatgptState(null, false).badge.text, 'Not connected')
})

test('ChatGPT plan: the pending line shows only while signing in', () => {
  assert.equal(chatgptState(gpt('disconnected', false), true).pending, CHATGPT_PENDING)
  assert.equal(chatgptState(gpt('disconnected', false), false).pending, null)
})

test('billing switches need a plan sign-in and an OpenAI key', () => {
  const signed = chatgptState(gpt('connected', true), false)
  assert.equal(billingShown(signed, true), true)
  assert.equal(billingShown(signed, false), false)
  assert.equal(billingShown(chatgptState(gpt('connected', false), false), true), true)
  assert.equal(billingShown(chatgptState(gpt('disconnected', false), false), true), false)
  assert.equal(billingShown(chatgptState(gpt('reauth_required', false), false), true), false)
})

const C = (state: ClaudePlanStatus['state'], enabled: boolean, plan?: string): ClaudePlanStatus => ({ state, enabled, prewarm: false, ...(plan ? { plan } : {}) })

test('Claude plan: badge, steps and action per state', () => {
  const on = claudeState(C('signed_in', true, 'max'))
  assert.deepEqual([on.badge.text, on.steps, on.action, on.planLine, on.showLimits], ['Connected', [], 'disable', 'Max plan', true])
  const off = claudeState(C('signed_in', false, 'max'))
  assert.deepEqual([off.badge.text, off.steps, off.action, off.planLine, off.showLimits], ['Not connected', [], 'enable', null, true])
  const out = claudeState(C('signed_out', false))
  assert.deepEqual([out.badge.text, out.steps, out.action, out.showLimits], ['Not connected', ['signin'], null, false])
  const exp = claudeState(C('expired', false))
  assert.deepEqual([exp.badge.text, exp.badge.cls, exp.steps], ['Sign-in expired', 'bad', ['signin']])
  const none = claudeState(C('not_installed', false))
  assert.deepEqual([none.badge.text, none.steps, none.action], ['Not connected', ['install', 'signin'], null])
  assert.equal(claudeState(C('expired', true)).canTurnOff, true)
  assert.equal(claudeState(C('signed_in', true)).canTurnOff, false)
})

test('API key rows: badge, buttons and lines', () => {
  const none = keyState({ connected: false, source: null }, false)
  assert.deepEqual([none.badge.text, none.primary, none.hasKey, none.line, none.origin], ['Not connected', 'Add key', false, null, null])
  const ok = keyState({ connected: true, source: 'settings', last4: 'abcd' }, false)
  assert.deepEqual([ok.badge.text, ok.primary, ok.canRemove, ok.line], ['Connected', 'Replace', true, 'Key ending in abcd'])
  const bad = keyState({ connected: false, source: 'settings', last4: 'abcd', error: 'Invalid key' }, false)
  assert.deepEqual([bad.badge.text, bad.badge.cls, bad.error], ['Not working', 'bad', 'Invalid key'])
  const env = keyState({ connected: true, source: 'env', last4: 'wxyz' }, false)
  assert.deepEqual([env.canRemove, env.origin], [false, KEY_FROM_ENV])
  assert.equal(keyState({ connected: true, source: 'env', last4: 'wxyz' }, true).origin, KEY_FROM_ENV_DEV)
})
