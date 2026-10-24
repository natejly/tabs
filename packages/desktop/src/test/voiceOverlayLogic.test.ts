import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gateAfter, voiceOverlayVisible, type OverlayGate } from '../main/voiceOverlayLogic'

test('voice overlay shows when a session starts and hides when it ends or is closed', () => {
  let g: OverlayGate = { active: false, closed: false }
  assert.equal(voiceOverlayVisible(g), false)
  g = gateAfter(g, 'start')
  assert.equal(voiceOverlayVisible(g), true)
  g = gateAfter(g, 'close')
  assert.equal(voiceOverlayVisible(g), false)
  g = gateAfter(g, 'start')
  assert.equal(voiceOverlayVisible(g), true)
  g = gateAfter(g, 'end')
  assert.equal(voiceOverlayVisible(g), false)
})
