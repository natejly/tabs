import assert from 'node:assert/strict'
import { test } from 'node:test'
import { termClipboardKey, termNavKey, termPassesToApp } from '../renderer/src/plugins/coding/termKeys'

const e = (o: Partial<Record<'key' | 'code' | 'type', string> & Record<'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey', boolean>>) => ({ type: 'keydown', key: '', code: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o })

test('off the Mac, app chords with Shift or Alt on top of Ctrl leave the terminal', () => {
  const ctrl = { ctrlKey: true }
  assert.equal(termPassesToApp(e({ ...ctrl, shiftKey: true, key: 'E', code: 'KeyE' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, shiftKey: true, key: 'T', code: 'KeyT' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, altKey: true, key: 'ArrowUp', code: 'ArrowUp' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, altKey: true, key: 'ArrowDown', code: 'ArrowDown' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, shiftKey: true, key: '{', code: 'BracketLeft' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, shiftKey: true, key: '}', code: 'BracketRight' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, altKey: true, key: '2', code: 'Digit2' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, shiftKey: true, key: '|', code: 'Backslash' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, shiftKey: true, key: 'Tab', code: 'Tab' }), false), true)
  assert.equal(termPassesToApp(e({ ...ctrl, shiftKey: true, key: 'A', code: 'KeyA' }), false), true, 'jump to the waiting approval')
})

test('off the Mac, plain Ctrl+letter stays with the shell, and so does a Shift/Alt chord the app does not own', () => {
  for (const l of ['b', 'k', 'l', 'a', 'e', 'r', 'u', 'n', 't', 'i', 'o', 'f', 'd', 'c', 'v']) assert.equal(termPassesToApp(e({ ctrlKey: true, key: l, code: `Key${l.toUpperCase()}` }), false), false, `Ctrl+${l}`)
  assert.equal(termPassesToApp(e({ ctrlKey: true, shiftKey: true, key: 'Q', code: 'KeyQ' }), false), false) // Ctrl+Shift+X is the worktree-mode chord now (P37)
  assert.equal(termPassesToApp(e({ ctrlKey: true, altKey: true, key: 'x', code: 'KeyX' }), false), false)
  assert.equal(termPassesToApp(e({ shiftKey: true, key: 'E', code: 'KeyE' }), false), false, 'no Ctrl, nothing to do with the app')
  assert.equal(termPassesToApp(e({ ctrlKey: true, metaKey: true, shiftKey: true, key: 'E', code: 'KeyE' }), false), false, 'the other platform\'s key mixed in')
})

test('Ctrl+Shift+C copies and Ctrl+Shift+V pastes off the Mac, and neither goes to the app', () => {
  const c = e({ ctrlKey: true, shiftKey: true, key: 'C', code: 'KeyC' }), v = e({ ctrlKey: true, shiftKey: true, key: 'V', code: 'KeyV' })
  assert.equal(termClipboardKey(c, false), 'copy')
  assert.equal(termClipboardKey(v, false), 'paste')
  assert.equal(termPassesToApp(c, false), false)
  assert.equal(termPassesToApp(v, false), false)
  assert.equal(termClipboardKey(c, true), null, 'on the Mac Cmd+C copies')
  assert.equal(termClipboardKey(e({ ctrlKey: true, key: 'c', code: 'KeyC' }), false), null, 'plain Ctrl+C is the interrupt')
  assert.equal(termClipboardKey(e({ ctrlKey: true, shiftKey: true, key: 'c', code: 'KeyJ' }), false), 'copy', 'typed letter wins (Dvorak)')
})

test('Mac: Cmd chords are not rerouted; only the close key and Cmd+J leave', () => {
  assert.equal(termPassesToApp(e({ metaKey: true, shiftKey: true, key: 'E', code: 'KeyE' }), true), false)
  assert.equal(termPassesToApp(e({ ctrlKey: true, shiftKey: true, key: 'E', code: 'KeyE' }), true), false, 'Ctrl+Shift chords are the shell\'s on the Mac')
  assert.equal(termPassesToApp(e({ metaKey: true, key: 'c', code: 'KeyC' }), true), false)
  assert.equal(termPassesToApp(e({ metaKey: true, key: 'w', code: 'KeyW' }), true), true)
  assert.equal(termPassesToApp(e({ metaKey: true, key: 'j', code: 'KeyJ' }), true), true)
})

test('the close key and Mod+J keep leaving the terminal on both platforms; Mod+J follows the typed letter', () => {
  assert.equal(termPassesToApp(e({ ctrlKey: true, key: 'w', code: 'KeyW' }), false), true)
  assert.equal(termPassesToApp(e({ ctrlKey: true, key: 'j', code: 'KeyJ' }), false), true)
  assert.equal(termPassesToApp(e({ ctrlKey: true, key: 'j', code: 'KeyC' }), false), true, 'Dvorak')
  assert.equal(termPassesToApp(e({ ctrlKey: true, key: 'c', code: 'KeyJ' }), false), false)
  assert.equal(termPassesToApp(e({ ctrlKey: true, altKey: true, key: 'j', code: 'KeyJ' }), false), false)
  assert.equal(termPassesToApp(e({ type: 'keyup', ctrlKey: true, key: 'j', code: 'KeyJ' }), false), false, 'keydown only, as before')
})

test('select all, jump to start and jump to latest: the platform keys, and nothing else is taken', () => {
  const k = (key: string, o: Record<string, boolean>) => ({ key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, type: 'keydown', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...o }) as never
  assert.equal(termNavKey(k('A', { ctrlKey: true, shiftKey: true }), false), 'selectAll')
  assert.equal(termNavKey(k('a', { metaKey: true }), true), 'selectAll')
  assert.equal(termNavKey(k('Home', { ctrlKey: true, shiftKey: true }), false), 'start')
  assert.equal(termNavKey(k('End', { metaKey: true, shiftKey: true }), true), 'latest')
  assert.equal(termNavKey(k('a', { ctrlKey: true }), false), null) // the shell's own start of line
  assert.equal(termNavKey(k('Home', { ctrlKey: true }), false), null)
})
