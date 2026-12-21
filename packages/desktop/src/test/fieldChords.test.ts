import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_CHORDS, RESERVED_COCOA, WEB_CHORDS } from '../shared/appChords'
import { FIELD_CHORDS, matchFieldChord, type FieldKeyEvent } from '../shared/fieldChords'

const ev = (o: Partial<FieldKeyEvent>): FieldKeyEvent => ({ key: '', code: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...o })

test('no field chord is an app chord', () => {
  const app = new Set(Object.values(APP_CHORDS))
  for (const [id, c] of Object.entries(FIELD_CHORDS)) assert.equal(app.has(c), false, `${id}=${c}`)
})

test('Mod+ArrowRight stays the web forward chord and a reserved Cocoa chord', () => {
  assert.equal(WEB_CHORDS.webforward, 'Mod+ArrowRight')
  assert.equal(FIELD_CHORDS.word, 'Mod+ArrowRight')
  assert.ok(RESERVED_COCOA.includes('Mod+ArrowRight'))
})

test('the trigger matches on the key code, so Option on a Mac layout still works', () => {
  assert.equal(matchFieldChord(ev({ key: '«', code: 'Backslash', altKey: true }), true), 'trigger')
  assert.equal(matchFieldChord(ev({ key: '\\', code: 'Backslash', altKey: true }), false), 'trigger')
  assert.equal(matchFieldChord(ev({ key: '\\', code: 'Backslash' }), true), null)
  assert.equal(matchFieldChord(ev({ key: '\\', code: 'Backslash', altKey: true, metaKey: true }), true), null) // ⌘⌥\ is split right
})

test('accept, word and dismiss need the exact modifiers', () => {
  assert.equal(matchFieldChord(ev({ key: 'Tab' }), true), 'accept')
  assert.equal(matchFieldChord(ev({ key: 'Tab', shiftKey: true }), true), null)
  assert.equal(matchFieldChord(ev({ key: 'Tab', ctrlKey: true }), true), null) // Ctrl+Tab switches tabs
  assert.equal(matchFieldChord(ev({ key: 'Escape' }), true), 'dismiss')
  assert.equal(matchFieldChord(ev({ key: 'ArrowRight', metaKey: true }), true), 'word')
  assert.equal(matchFieldChord(ev({ key: 'ArrowRight', ctrlKey: true }), true), null)
  assert.equal(matchFieldChord(ev({ key: 'ArrowRight', ctrlKey: true }), false), 'word')
  assert.equal(matchFieldChord(ev({ key: 'ArrowRight', metaKey: true, shiftKey: true }), true), null) // selection
  assert.equal(matchFieldChord(ev({ key: 'ArrowRight' }), true), null)
})
