import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closePlan, closeTarget, isCloseKey } from '../renderer/src/lib/closeKey'

const key = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({ key: 'w', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('closeTarget: layer beats tile beats tab', () => {
  assert.equal(closeTarget({ layer: true, tiled: true }), 'layer')
  assert.equal(closeTarget({ layer: true, tiled: false }), 'layer')
  assert.equal(closeTarget({ layer: false, tiled: true }), 'tile')
  assert.equal(closeTarget({ layer: false, tiled: false }), 'tab')
})

test('isCloseKey: plain Cmd/Ctrl+W only', () => {
  assert.equal(isCloseKey(key({ metaKey: true }), true), true)
  assert.equal(isCloseKey(key({ key: 'W', metaKey: true }), true), true)
  assert.equal(isCloseKey(key({ ctrlKey: true }), true), false)
  assert.equal(isCloseKey(key({ ctrlKey: true }), false), true)
  assert.equal(isCloseKey(key({ metaKey: true, shiftKey: true }), true), false) // Cmd+Shift+W is the window
  assert.equal(isCloseKey(key({ metaKey: true, altKey: true }), true), false)
  assert.equal(isCloseKey(key({ key: 'x', metaKey: true }), true), false)
})

test('⌘W on a Main-chat pane closes the pane when split, does nothing when it is the only pane, never archives', () => {
  assert.equal(closePlan({ main: true, tiled: true }), 'pane')
  assert.equal(closePlan({ main: true, tiled: false }), 'none')
  assert.equal(closePlan({ main: false, tiled: true }), 'pane')
  assert.equal(closePlan({ main: false, tiled: false }), 'tab')
})
