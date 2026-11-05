import assert from 'node:assert/strict'
import { test } from 'node:test'
import { helpLine, isHelpAsk, showHelp, clearHelp } from '../renderer/src/lib/helpme'
import { PLAIN, TAILSCALE_STEP } from '../renderer/src/lib/plain'
import { visibleSettingsPages } from '../renderer/src/lib/nav'
import { PLAIN_ERROR, presenceLine, retryText, shownError } from '../renderer/src/lib/visibility'

const JARGON = /\b(plugin|container|token|MCP|subagent)\b/i

test('everyday settings are the task pages, and the core five keep one plain line each', () => {
  assert.deepEqual(visibleSettingsPages(false), ['general', 'autonomy', 'appearance', 'apps', 'devices', 'voice', 'routines', 'models', 'usage', 'health', 'memory', 'activity'])
  assert.equal(PLAIN.devSection, 'Advanced')
  assert.equal(PLAIN.devLabel, 'Dev mode')
  const hints = PLAIN.sectionHint
  assert.deepEqual(hints && Object.keys(hints), ['general', 'autonomy', 'appearance', 'apps', 'devices'])
  for (const s of [PLAIN.devHint, PLAIN.notifyHint, PLAIN.morningHint, PLAIN.welcomeBody, ...Object.values(hints ?? {})]) {
    assert.equal(s.includes('\n'), false, s)
    assert.equal(JARGON.test(s), false, s)
  }
})

test('help me and what is this explain the current screen in one sentence', () => {
  assert.equal(isHelpAsk('help me'), true)
  assert.equal(isHelpAsk('What is this?'), true)
  assert.equal(isHelpAsk('help me book a table'), false)
  assert.equal(showHelp('help me', { view: 'chat' }), helpLine({ view: 'chat' }))
  assert.equal(helpLine({ view: 'chat' }).includes('Hold fn'), false)
  assert.match(helpLine({ view: 'chat' }), /microphone/)
  assert.match(helpLine({ view: 'settings' }), /Dev mode/)
  assert.equal(JARGON.test(helpLine({ view: 'inbox' })), false)
  assert.equal(showHelp('hello', { view: 'chat' }), null)
  clearHelp()
})

test('errors stay plain with a retry', () => {
  assert.equal(shownError('{"error":"nope"}', false), PLAIN_ERROR)
  assert.equal(shownError('{"error":"nope"}', true), '{"error":"nope"}')
  assert.equal(retryText([{ body: { kind: 'user_message', text: 'hi', initiator: 'user' } }, { body: { kind: 'error', message: 'x' } }]), 'hi')
  assert.equal(presenceLine(true, ''), null)
  assert.equal(presenceLine(true, 'Checking the calendar'), 'Checking the calendar')
  assert.equal(presenceLine(false, 'Checking the calendar'), null)
  assert.equal(TAILSCALE_STEP, 'tailscale')
})
