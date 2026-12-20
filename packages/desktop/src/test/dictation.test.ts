import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipEngine, dictateShortcut, getDictation, insertAt, setDictation } from '../renderer/src/lib/dictation'

const key = (k: string, o: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean }> = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('⌘D and ⌘⇧D toggle on a Mac, Ctrl+D elsewhere; Esc discards only while recording', () => {
  assert.equal(dictateShortcut(key('d', { metaKey: true }), true, false), 'toggle')
  assert.equal(dictateShortcut(key('D', { metaKey: true, shiftKey: true }), true, false), 'toggle')
  assert.equal(dictateShortcut(key('d', { ctrlKey: true }), true, false), null) // Ctrl+D is not the Mac chord
  assert.equal(dictateShortcut(key('d', { ctrlKey: true }), false, false), 'toggle')
  assert.equal(dictateShortcut(key('d', { metaKey: true, repeat: true }), true, false), null)
  assert.equal(dictateShortcut(key('Escape'), true, true), 'cancel')
  assert.equal(dictateShortcut(key('Escape'), true, false), null)
})

test('insertAt puts words at the caret, replaces a selection, and adds a space only when needed', () => {
  assert.deepEqual(insertAt('', 0, 0, 'hello'), { value: 'hello', caret: 5 })
  assert.deepEqual(insertAt('fix the', 7, 7, 'bug'), { value: 'fix the bug', caret: 11 })
  assert.deepEqual(insertAt('fix the ', 8, 8, 'bug'), { value: 'fix the bug', caret: 11 })
  assert.deepEqual(insertAt('fix XX now', 4, 6, 'the bug'), { value: 'fix the bug now', caret: 11 })
  assert.deepEqual(insertAt('abc', null, null, 'd'), { value: 'abc d', caret: 5 })
})

test('clipEngine: none when dictation is unavailable, local clips are converted in the page', () => {
  assert.equal(clipEngine({ dictation: { available: false }, transcriber: {} }), null)
  assert.equal(clipEngine({ dictation: { available: true }, transcriber: { effective: 'local' } }), 'local')
  assert.equal(clipEngine({ dictation: { available: true }, transcriber: { effective: 'openai' } }), 'openai')
})

test('one recording owner at a time', () => {
  setDictation({ target: 'a', partial: 'hel' })
  assert.deepEqual(getDictation(), { target: 'a', partial: 'hel' })
  setDictation({ target: null })
  assert.deepEqual(getDictation(), { target: null, partial: '' })
})
