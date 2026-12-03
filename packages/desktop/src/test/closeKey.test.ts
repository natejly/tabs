import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LAYER, isCloseKey } from '../renderer/src/lib/closeKey'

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

test('LAYER: a listbox is a layer only as a popover, never as page content', () => {
  const parts = LAYER.split(', ')
  assert.ok(parts.includes('[role="listbox"][data-ui-layer]'))
  assert.ok(!parts.includes('[role="listbox"]'))
})
