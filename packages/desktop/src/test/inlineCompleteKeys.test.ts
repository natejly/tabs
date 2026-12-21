import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ghostKeyDecision } from '../renderer/src/plugins/inline-complete/engine'

const ev = (o: Partial<{ key: string; code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }>) => ({ key: '', code: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o })
const G = { pos: 3, text: ' abc' }

const TAB = ev({ key: 'Tab', code: 'Tab' })
const ESC = ev({ key: 'Escape', code: 'Escape' })
const CMD_RIGHT = ev({ key: 'ArrowRight', code: 'ArrowRight', metaKey: true })
const CTRL_RIGHT = ev({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true })
const RIGHT = ev({ key: 'ArrowRight', code: 'ArrowRight' })
// Option+Backslash on a Mac layout types a guillemet: the key is « but the code stays Backslash.
const TRIGGER = ev({ key: '«', code: 'Backslash', altKey: true })

test('with a ghost', () => {
  assert.equal(ghostKeyDecision(G, TAB, { mac: true }), 'accept')
  assert.equal(ghostKeyDecision(G, ESC, { mac: true }), 'dismiss')
  assert.equal(ghostKeyDecision(G, CMD_RIGHT, { mac: true }), 'word')
  assert.equal(ghostKeyDecision(G, CTRL_RIGHT, { mac: false }), 'word')
  assert.equal(ghostKeyDecision(G, TRIGGER, { mac: true }), 'trigger')
})

test('without a ghost every key is the field’s own, except the trigger', () => {
  for (const e of [TAB, ESC, CMD_RIGHT, RIGHT]) assert.equal(ghostKeyDecision(null, e, { mac: true }), 'pass')
  assert.equal(ghostKeyDecision(null, TRIGGER, { mac: true }), 'trigger')
})

test('modifiers that do not match pass', () => {
  assert.equal(ghostKeyDecision(G, ev({ key: 'Tab', code: 'Tab', shiftKey: true }), { mac: true }), 'pass')
  assert.equal(ghostKeyDecision(G, ev({ key: 'Escape', code: 'Escape', shiftKey: true }), { mac: true }), 'pass')
  assert.equal(ghostKeyDecision(G, CTRL_RIGHT, { mac: true }), 'pass', 'Ctrl+Right is not the word chord on a Mac')
  assert.equal(ghostKeyDecision(G, CMD_RIGHT, { mac: false }), 'pass')
  assert.equal(ghostKeyDecision(G, RIGHT, { mac: true }), 'pass', 'plain Right moves the caret in tab mode')
})

test('a picker or composition passes everything, the trigger too', () => {
  for (const e of [TAB, ESC, CMD_RIGHT, TRIGGER]) {
    assert.equal(ghostKeyDecision(G, e, { mac: true, pickerOpen: true }), 'pass')
    assert.equal(ghostKeyDecision(G, e, { mac: true, composing: true }), 'pass')
  }
})

test('acceptKey arrow: Right at the line end accepts, Tab is the field’s', () => {
  assert.equal(ghostKeyDecision(G, RIGHT, { mac: true, acceptKey: 'arrow', atLineEnd: true }), 'accept')
  assert.equal(ghostKeyDecision(G, RIGHT, { mac: true, acceptKey: 'arrow', atLineEnd: false }), 'pass')
  assert.equal(ghostKeyDecision(G, TAB, { mac: true, acceptKey: 'arrow' }), 'pass')
  assert.equal(ghostKeyDecision(G, ESC, { mac: true, acceptKey: 'arrow' }), 'dismiss')
  assert.equal(ghostKeyDecision(G, CMD_RIGHT, { mac: true, acceptKey: 'arrow' }), 'word')
  assert.equal(ghostKeyDecision(null, RIGHT, { mac: true, acceptKey: 'arrow', atLineEnd: true }), 'pass')
})
