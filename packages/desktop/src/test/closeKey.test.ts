import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LAYER, isCloseKey } from '../renderer/src/lib/closeKey'
import { modOnly } from '../renderer/src/lib/keynav'

const key = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({ key: 'w', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('isCloseKey: plain Cmd/Ctrl+W only', () => {
  assert.equal(isCloseKey(key({ metaKey: true }), true), true)
  assert.equal(isCloseKey(key({ key: 'W', metaKey: true }), true), true)
  assert.equal(isCloseKey(key({ ctrlKey: true }), true), false)
  assert.equal(isCloseKey(key({ ctrlKey: true }), false), true)
  assert.equal(isCloseKey(key({ metaKey: true, shiftKey: true }), true), false) // Cmd+Shift+W is the window
  assert.equal(isCloseKey(key({ metaKey: true, altKey: true }), true), false)
  assert.equal(isCloseKey(key({ key: 'x', metaKey: true }), true), false)
})

test('isCloseKey: the other platform\'s modifier never mixes in', () => {
  assert.equal(isCloseKey(key({ metaKey: true, ctrlKey: true }), true), false) // Cmd+Ctrl+W on a Mac
  assert.equal(isCloseKey(key({ metaKey: true, ctrlKey: true }), false), false) // Win+Ctrl+W off the Mac
  assert.equal(isCloseKey(key({ metaKey: true }), false), false) // Super+W off the Mac
})

test('modOnly: the platform key alone', () => {
  assert.equal(modOnly({ metaKey: true, ctrlKey: false }, true), true)
  assert.equal(modOnly({ metaKey: true, ctrlKey: true }, true), false)
  assert.equal(modOnly({ metaKey: false, ctrlKey: true }, true), false)
  assert.equal(modOnly({ metaKey: false, ctrlKey: true }, false), true)
  assert.equal(modOnly({ metaKey: true, ctrlKey: true }, false), false)
})

test('LAYER: a listbox is a layer only as a popover, never as page content', () => {
  const parts = LAYER.split(', ')
  assert.ok(parts.includes('[role="listbox"][data-ui-layer]'))
  assert.ok(!parts.includes('[role="listbox"]'))
})
