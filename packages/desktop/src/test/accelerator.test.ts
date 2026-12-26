import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acceleratorFrom, prettyAccelerator } from '../renderer/src/lib/accelerator'

const k = (o: Partial<Parameters<typeof acceleratorFrom>[0]>) => ({ key: 'a', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('modifier-only press is not a shortcut', () => assert.equal(acceleratorFrom(k({ key: 'Alt', altKey: true })), null))
test('letters use the physical key', () => assert.equal(acceleratorFrom(k({ key: 'Ω', code: 'KeyZ', altKey: true, metaKey: true })), 'Command+Alt+Z'))
test('space and arrows are named', () => {
  assert.equal(acceleratorFrom(k({ key: ' ', code: 'Space', altKey: true })), 'Alt+Space')
  assert.equal(acceleratorFrom(k({ key: '\u00a0', code: 'Space', altKey: true })), 'Alt+Space')
  assert.equal(acceleratorFrom(k({ key: 'ArrowUp', ctrlKey: true, shiftKey: true })), 'Control+Shift+Up')
})
test('pretty', () => {
  assert.equal(prettyAccelerator('Command+Shift+K', true), '⌘ ⇧ K')
  assert.equal(prettyAccelerator('Alt+Space', false), 'Alt + Space')
  assert.equal(prettyAccelerator('Control+Shift+Y', false), 'Ctrl + Shift + Y')
})
