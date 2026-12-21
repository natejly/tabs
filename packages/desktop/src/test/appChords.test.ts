import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_CHORDS, WEB_CHORDS, RESERVED_ALLOWED, chordToKey, isAppChord, reservedChord, type KeyInput } from '../shared/appChords'
import { EXTRA_CHORDS, bindable, chordOf } from '../shared/keybindings'

const k = (key: string, o: Partial<KeyInput> = {}): KeyInput => ({ key, code: '', shift: false, meta: false, control: false, alt: false, ...o })

test('KB-1: the sidebar keys all live in appChords.ts', () => {
  assert.equal(APP_CHORDS.sidebar, 'Mod+B')
  assert.equal(APP_CHORDS.sidebar2, 'Ctrl+Mod+S')
  assert.equal(APP_CHORDS.hidesidebar, 'Mod+\\')
})

test('Ctrl+Mod+S is ⌃⌘S: both modifiers, nothing else (NM-016)', () => {
  assert.equal(isAppChord(k('s', { control: true, meta: true }), true), true)
  assert.equal(isAppChord(k('s', { meta: true }), true), false) // ⌘S alone is not the sidebar
  assert.equal(isAppChord(k('s', { control: true }), true), false)
  assert.equal(chordOf({ key: 's', code: 'KeyS', metaKey: true, ctrlKey: true, shiftKey: false, altKey: false }, true), 'Ctrl+Mod+S')
  assert.equal(chordOf({ key: 'b', code: 'KeyB', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }, true), 'Mod+B')
})

test('chordToKey replays a chord as the key press that matches it', () => {
  for (const [id, c] of Object.entries(APP_CHORDS)) {
    const key = chordToKey(c, true)
    assert.equal(isAppChord(key, true), true, `${id} (${c}) must match its own replay`)
  }
  assert.deepEqual(chordToKey('Ctrl+Mod+S', true), { key: 's', code: 'KeyS', shift: false, alt: false, meta: true, control: true })
})

test('NM-058: no app chord takes a Cocoa text-editing or system chord, except the listed ones', () => {
  const all = { ...APP_CHORDS, ...WEB_CHORDS, ...EXTRA_CHORDS }
  const bad = Object.entries(all).filter(([id, c]) => reservedChord(c) && !RESERVED_ALLOWED.includes(id)).map(([id, c]) => `${id}=${c}`)
  assert.deepEqual(bad, [])
  assert.equal(reservedChord(WEB_CHORDS.webback!), 'cocoa') // allowlisted because it runs only while no field has focus
  assert.equal(reservedChord('Ctrl+A'), 'cocoa'); assert.equal(reservedChord('Alt+Shift+ArrowLeft'), 'cocoa'); assert.equal(reservedChord('Mod+H'), 'system'); assert.equal(reservedChord('Mod+Shift+K'), null)
})

test('the rebind path rejects ⌃A and ⌘H, accepts ordinary chords', () => {
  assert.equal(bindable('Ctrl+A'), false)
  assert.equal(bindable('Mod+H'), false)
  assert.equal(bindable('Mod+Shift+K'), true)
  assert.equal(bindable('F6'), true)
})
