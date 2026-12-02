import assert from 'node:assert/strict'
import { test } from 'node:test'
import './index.js' // loads the plugin first: session.ts alone meets tool.ts through a circular import
import * as B from './session.js'

test('keyEvent: shift+a types "A" (not "a"), shift+digit types the shifted symbol, and the key event carries the code', () => {
  assert.deepEqual(B.keyEvent('a'), { key: 'a', code: 'KeyA', modifiers: 0, windowsVirtualKeyCode: 65, text: 'a' })
  assert.deepEqual(B.keyEvent('shift+a'), { key: 'A', code: 'KeyA', modifiers: 8, windowsVirtualKeyCode: 65, text: 'A' })
  assert.equal(B.keyEvent('Shift+A').text, 'A')
  assert.equal(B.keyEvent('shift+1').text, '!'); assert.equal(B.keyEvent('shift+1').code, 'Digit1')
  assert.equal(B.keyEvent('shift+/').text, '?')
  assert.equal(B.keyEvent('1').text, '1')
})

test('keyEvent: other combinations', () => {
  // ctrl, meta and alt make a shortcut, never a character
  for (const c of ['ctrl+a', 'meta+a', 'cmd+a', 'alt+a', 'ctrl+shift+a']) assert.equal(B.keyEvent(c).text, undefined, c)
  assert.deepEqual(B.keyEvent('ctrl+a').commands, ['selectAll']); assert.deepEqual(B.keyEvent('ctrl+shift+z').commands, ['redo']); assert.deepEqual(B.keyEvent('meta+z').commands, ['undo'])
  assert.equal(B.keyEvent('ctrl+q').commands, undefined)
  assert.equal(B.keyEvent('ctrl+a').modifiers, 2); assert.equal(B.keyEvent('meta+a').modifiers, 4); assert.equal(B.keyEvent('alt+shift+x').modifiers, 9)
  assert.deepEqual(B.keyEvent('Enter'), { key: 'Enter', modifiers: 0, windowsVirtualKeyCode: 13, text: '\r' })
  assert.equal(B.keyEvent('shift+Enter').text, '\r'); assert.equal(B.keyEvent('ctrl+Enter').text, undefined)
  assert.equal(B.keyEvent('Tab').text, undefined); assert.equal(B.keyEvent('shift+Tab').modifiers, 8); assert.equal(B.keyEvent('ArrowDown').key, 'ArrowDown')
  assert.equal(B.keyEvent('space').text, ' '); assert.equal(B.keyEvent('shift+space').text, ' ')
  assert.throws(() => B.keyEvent(''), /must name a key/); assert.throws(() => B.keyEvent('banana'), /Unknown key/)
})

test('pressKey sends keyDown with text for a typed character, rawKeyDown for a shortcut, and keyUp without text', async () => {
  const sent: { method: string; params: any }[] = []
  const s = { sids: new Map([['t1', 'sid']]), cdp: { send: async (method: string, params: any) => (sent.push({ method, params }), {}) } } as unknown as B.Session
  await B.pressKey(s, 't1', 'shift+a')
  assert.deepEqual(sent.map((x) => [x.params.type, x.params.key, x.params.text, x.params.modifiers]), [['keyDown', 'A', 'A', 8], ['keyUp', 'A', undefined, 8]])
  sent.length = 0
  await B.pressKey(s, 't1', 'ctrl+a')
  assert.deepEqual(sent.map((x) => [x.params.type, x.params.text, x.params.commands]), [['rawKeyDown', undefined, ['selectAll']], ['keyUp', undefined, undefined]])
})

test('parseSize: fill, presets and WIDTHxHEIGHT within 100 to 4000', () => {
  assert.equal(B.parseSize(' Fill '), 'fill')
  assert.deepEqual(B.parseSize('phone'), [390, 844]); assert.deepEqual(B.parseSize('tablet'), [820, 1180]); assert.deepEqual(B.parseSize('desktop'), [1440, 900])
  assert.deepEqual(B.parseSize('800x600'), [800, 600]); assert.deepEqual(B.parseSize('1024 × 768'), [1024, 768])
  for (const bad of ['', 'big', '99x500', '4001x500', '800', '800x', 'x600']) assert.throws(() => B.parseSize(bad), /Size must be/, bad)
})

test('keyEvent never carries a clipboard command: paste reads the owner\'s system clipboard, copy and cut write to it', () => {
  for (const c of ['ctrl+v', 'meta+v', 'cmd+v', 'command+v', 'ctrl+shift+v', 'ctrl+c', 'meta+c', 'ctrl+x', 'cmd+x', 'alt+meta+v']) assert.equal(B.keyEvent(c).commands, undefined, c)
  for (const c of ['ctrl+a', 'meta+a', 'ctrl+z', 'ctrl+shift+z', 'meta+shift+z']) assert.ok(B.keyEvent(c).commands!.every((x) => ['selectAll', 'undo', 'redo'].includes(x)), c)
})
