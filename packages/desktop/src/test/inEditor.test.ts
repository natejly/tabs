import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appKey, inEditor } from '../renderer/src/lib/inEditor'

const el = (match: boolean) => ({ closest: (s: string) => (match && s.includes('.cm-editor') ? {} : null) }) as unknown as EventTarget
const key = (k: string, target: EventTarget | null, o: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key: k, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, target, ...o })

test('inEditor: only a target inside a CodeMirror editor or live-preview document counts', () => {
  assert.equal(inEditor({ target: el(true) }), true)
  assert.equal(inEditor({ target: el(false) }), false)
  assert.equal(inEditor({ target: null }), false)
  assert.equal(inEditor({ target: {} as EventTarget }), false)
})

test('appKey: Cmd+I (and the other global Cmd keys) reach the app outside an editor and are held back inside one', () => {
  for (const k of ['i', 'k', '1', 'n']) {
    assert.equal(appKey(key(k, el(false)), true), k, `${k} outside`)
    assert.equal(appKey(key(k, el(true)), true), null, `${k} inside`)
  }
  assert.equal(appKey(key('i', el(false), { metaKey: false }), true), null) // no Cmd
  assert.equal(appKey(key('i', el(false), { metaKey: false, ctrlKey: true }), false), 'i') // Ctrl off the Mac
  assert.equal(appKey(key('i', el(false), { shiftKey: true }), true), null)
  assert.equal(appKey(key('i', el(false), { altKey: true }), true), null)
  assert.equal(appKey(key('i', el(false), { ctrlKey: true }), true), null) // Ctrl+Cmd on the Mac: the other platform's modifier is mixed in
  assert.equal(appKey(key('i', el(false), { ctrlKey: true, metaKey: true }), false), null) // Ctrl+Meta off the Mac
})
