import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addBotWeb, botWebSnapshot as read, clearBotWebPresence, resetBotWeb, setBotWebAct } from '../renderer/src/lib/botWeb'

test('relay closed drops every act and marks presence down; the next act brings it back', () => {
  resetBotWeb()
  addBotWeb({ key: 'k', agentId: 'a', url: 'http://x' })
  setBotWebAct('k', { kind: 'click', caption: 'Clicking', rect: { x: 1, y: 2, w: 3, h: 4 } })
  assert.equal(read().acts.k?.caption, 'Clicking')
  assert.equal(read().down, false)
  clearBotWebPresence()
  assert.deepEqual(read().acts, {})
  assert.equal(read().down, true)
  assert.equal(read().entries.length, 1) // the tab itself stays
  setBotWebAct('k', { kind: 'type', caption: 'Typing', rect: { x: 0, y: 0, w: 1, h: 1 } })
  assert.equal(read().down, false)
})
