import assert from 'node:assert/strict'
import { test } from 'node:test'
import { helpLine, isHelpAsk, showHelp, clearHelp } from '../renderer/src/lib/helpme'
import { HOLD_FN, holdFnHint } from '../renderer/src/lib/micHint'
import { PLAIN, TAILSCALE_STEP } from '../renderer/src/lib/plain'
import { visibleSettingsPages } from '../renderer/src/lib/nav'
import { PLAIN_ERROR, presenceLine, retryText, shownError } from '../renderer/src/lib/visibility'

const JARGON = /\b(plugin|container|token|MCP|subagent)\b/i

test('everyday settings keep Memory and Devices, and the Tweaker switch', () => {
  assert.deepEqual(visibleSettingsPages(false), ['general', 'memory', 'devices'])
  assert.equal(PLAIN.tweakerSection, 'Advanced')
  assert.equal(PLAIN.tweakerLabel, 'Tweaker mode')
  for (const s of [PLAIN.tweakerHint, PLAIN.notifyHint, PLAIN.morningHint, PLAIN.welcomeBody]) assert.equal(JARGON.test(s), false, s)
})

test('help me and what is this explain the current screen in one sentence', () => {
  assert.equal(isHelpAsk('help me'), true)
  assert.equal(isHelpAsk('What is this?'), true)
  assert.equal(isHelpAsk('help me book a table'), false)
  assert.equal(showHelp('help me', { view: 'chat' }), helpLine({ view: 'chat' }))
  assert.match(helpLine({ view: 'chat' }), /Hold fn to talk/)
  assert.match(helpLine({ view: 'settings' }), /Advanced/)
  assert.equal(JARGON.test(helpLine({ view: 'inbox' })), false)
  assert.equal(showHelp('hello', { view: 'chat' }), null)
  clearHelp()
})

test('the microphone hint shows once, and errors stay plain with a retry', () => {
  assert.equal(holdFnHint(false), HOLD_FN)
  assert.equal(holdFnHint(true), null)
  assert.equal(PLAIN.micLabel.includes('Hold fn'), true)
  assert.equal(shownError('{"error":"nope"}', false), PLAIN_ERROR)
  assert.equal(shownError('{"error":"nope"}', true), '{"error":"nope"}')
  assert.equal(retryText([{ body: { kind: 'user_message', text: 'hi', initiator: 'user' } }, { body: { kind: 'error', message: 'x' } }]), 'hi')
  assert.equal(presenceLine(true, ''), null)
  assert.equal(presenceLine(true, 'Checking the calendar…'), 'Checking the calendar…')
  assert.equal(presenceLine(false, 'Checking the calendar…'), null)
  assert.equal(TAILSCALE_STEP, 'tailscale')
})
