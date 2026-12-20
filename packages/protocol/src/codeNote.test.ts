import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeDelivery, codeNotifyHow, codeNoteAllowed, codeNotifyMode, codeNoteText } from './codeNote.js'

test('focus suppression: viewing that tab hears nothing; elsewhere in the app a toast; away a banner', () => {
  assert.equal(codeDelivery({ focused: true, visible: true, viewing: true }), 'none')
  assert.equal(codeDelivery({ focused: true, visible: true, viewing: false }), 'native', 'in the app but on another tab: the banner, there is no toast')
  assert.equal(codeDelivery({ focused: true, visible: true, viewing: false, toast: true }), 'toast')
  assert.equal(codeDelivery({ focused: true, visible: true, viewing: true, toast: true }), 'none')
  assert.equal(codeDelivery({ focused: false, visible: true, viewing: false, toast: true }), 'native', 'away: always the banner')
  assert.equal(codeNotifyHow('sound'), 'sound')
  assert.equal(codeNotifyHow('x'), 'both')
  assert.equal(codeDelivery({ focused: false, visible: true, viewing: true }), 'native', 'tab on screen but the window is not focused')
  assert.equal(codeDelivery({ focused: false, visible: false, viewing: false }), 'native')
  assert.equal(codeDelivery({ focused: true, visible: false, viewing: true }), 'native', 'minimized')
})

test('setting gating', () => {
  assert.equal(codeNotifyMode(undefined), 'all')
  assert.equal(codeNotifyMode('shout'), 'all')
  assert.equal(codeNotifyMode('off'), 'off')
  for (const k of ['needs', 'finished', 'failed', 'merged'] as const) {
    assert.equal(codeNoteAllowed('all', k), true)
    assert.equal(codeNoteAllowed('off', k), false)
    assert.equal(codeNoteAllowed('needs', k), k === 'needs')
  }
})

test('words are fixed per state; the title is the only variable', () => {
  assert.equal(codeNoteText('needs', 'approval', 'T'), 'Needs your approval: T')
  assert.equal(codeNoteText('needs', 'plan', 'T'), 'Needs you to review a plan: T')
  assert.equal(codeNoteText('needs', 'question', 'T'), 'Has a question for you: T')
  assert.equal(codeNoteText('needs', undefined, 'T'), 'Needs you: T')
  assert.equal(codeNoteText('merged', undefined, ''), 'Pull request merged')
})
