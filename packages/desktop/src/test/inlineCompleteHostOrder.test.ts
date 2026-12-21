// Finding 1: a plugin's Prec.highest keymap must outrank the host's own Prec.highest keys, so the field-extension slot comes first in both hosts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EditorState, Prec } from '@codemirror/state'
import { keymap, type KeyBinding } from '@codemirror/view'
import { claimsKey, keyClaim } from '../renderer/src/lib/fieldKeyClaim'

const src = (p: string) => readFileSync(new URL(`../renderer/src/${p}`, import.meta.url), 'utf8')

test('FileEditor: the plugin slot precedes the host keys', () => {
  const s = src('plugins/docs/FileEditor.tsx')
  const slot = s.indexOf('fxSlot.of(')
  assert.ok(slot > 0)
  assert.ok(slot < s.indexOf('mdKeys()'), 'fxSlot before mdKeys')
  assert.ok(slot < s.indexOf("key: 'Escape'"), 'fxSlot before the Escape binding')
})

test('RichField: the plugin slot precedes the host Prec.highest block', () => {
  const s = src('components/composer/RichField.tsx')
  const slot = s.indexOf('fx.of(')
  assert.ok(slot > 0)
  assert.ok(slot < s.indexOf('Prec.highest(['), 'fx before Prec.highest')
})

test('same-precedence keymaps are ordered by position: first wins', () => {
  const calls: string[] = []
  const bind = (name: string): KeyBinding[] => [{ key: 'Tab', run: () => { calls.push(name); return true } }]
  const state = EditorState.create({ extensions: [Prec.highest(keymap.of(bind('plugin'))), Prec.highest(keymap.of(bind('host')))] })
  const maps = state.facet(keymap).flat().map((b) => b.run!(undefined as never) && calls[calls.length - 1])
  assert.equal(maps[0], 'plugin')
})

test('claimsKey: true when any claim says so, a throwing claim is no claim', () => {
  const e = { key: 'Escape', code: 'Escape', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false }
  assert.equal(claimsKey(EditorState.create(), e), false)
  assert.equal(claimsKey(EditorState.create({ extensions: [keyClaim.of(() => { throw new Error('x') })] }), e), false)
  assert.equal(claimsKey(EditorState.create({ extensions: [keyClaim.of(() => false), keyClaim.of((k) => k.key === 'Escape')] }), e), true)
})

test('RichField consults claimsKey before the host key handler', () => {
  const s = src('components/composer/RichField.tsx')
  assert.ok(s.indexOf('claimsKey(v.state') > 0 && s.indexOf('claimsKey(v.state') < s.indexOf('props.current.onKeyDown(e)'))
})
