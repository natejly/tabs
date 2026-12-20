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

test('click refuses when another element covers the target at the click point (audit A04 browser-agent-08)', async () => {
  const mk = (hit: number | undefined, contains: boolean) => {
    const sent: string[] = []
    const s = { sids: new Map([['t1', 'sid']]), cdp: { send: async (m: string, p: any) => {
      sent.push(m)
      if (m === 'DOM.getContentQuads') return { quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }
      if (m === 'DOM.getNodeForLocation') return hit === undefined ? {} : { backendNodeId: hit }
      if (m === 'DOM.resolveNode') return { object: { objectId: 'o' + p.backendNodeId } }
      if (m === 'Runtime.callFunctionOn') return { result: { value: contains } }
      return {}
    } } } as unknown as B.Session
    return { s, sent }
  }
  const covered = mk(99, false)
  await assert.rejects(B.click(covered.s, 't1', 7), /covers that one/)
  assert.ok(!covered.sent.includes('Input.dispatchMouseEvent'), 'nothing was clicked')
  for (const ok of [mk(7, false), mk(99, true), mk(undefined, false)]) { await B.click(ok.s, 't1', 7); assert.ok(ok.sent.includes('Input.dispatchMouseEvent')) }
})

test('go stops polling readyState once the tab is blocked on a dialog (audit A04 browser-agent-07)', async () => {
  let evals = 0
  const s = { sids: new Map([['t1', 'sid']]), l: { desktop: true }, cdp: { send: async (m: string) => {
    if (m === 'Page.navigate') return {}
    if (m === 'Boathouse.status') return { loading: true, dialog: { type: 'alert', message: 'x' } }
    if (m === 'Runtime.evaluate') { evals++; return { result: { value: 'loading' } } }
    return {}
  } } } as unknown as B.Session
  assert.equal(await B.go(s, 't1', 'https://example.com/'), undefined)
  assert.equal(evals, 0)
})

import { keyEvent as _ke, pointerOf as _po, shortHref as _sh } from './session.js'
test('a21: keys, pointer options and link paths', () => {
  assert.equal(_ke('F5').windowsVirtualKeyCode, 116)
  assert.equal(_ke('F12').key, 'F12')
  const plus = _ke('ctrl++')
  assert.equal(plus.key, '+'); assert.equal(plus.modifiers, 2)
  assert.deepEqual(_po({ button: 'right', clickCount: 2, modifiers: ['shift', 'ctrl'] }), { button: 'right', clickCount: 2, modifiers: 10 })
  assert.throws(() => _po({ clickCount: 4 }), /clickCount/)
  assert.throws(() => _po({ modifiers: ['hyper'] }), /modifiers/)
  assert.equal(_sh('https://a.example/x/y?token=secret#f', 'https://a.example/'), '/x/y')
  assert.equal(_sh('https://b.example/p?q=1', 'https://a.example/'), 'b.example/p')
})
