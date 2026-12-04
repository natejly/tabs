import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appKey, inEditor } from '../renderer/src/lib/inEditor'

const el = (match: boolean) => ({ closest: (s: string) => (match && s.includes('.cm-editor') ? {} : null) }) as unknown as EventTarget
const md = { closest: (s: string) => (s.includes('data-md-editor') ? {} : null) } as unknown as EventTarget // live-preview document: matches the editor list, not `.cm-editor` alone
const key = (k: string, target: EventTarget | null, o: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({ key: k, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, target, ...o })

test('inEditor: only a target inside a CodeMirror editor or live-preview document counts', () => {
  assert.equal(inEditor({ target: el(true) }), true)
  assert.equal(inEditor({ target: el(false) }), false)
  assert.equal(inEditor({ target: null }), false)
  assert.equal(inEditor({ target: {} as EventTarget }), false)
})

test('appKey: Cmd+I (and the other global Cmd keys) reach the app outside an editor and are held back inside one', () => {
  for (const k of ['i', 'k', 'n', '.']) {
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

test('appKey: Cmd+, and Cmd+1-9 reach the app inside an editor; CodeMirror keeps 1-6 for markdown headings', () => {
  for (const t of [md, el(true)]) {
    assert.equal(appKey(key(',', t), true), ',')
    assert.equal(appKey(key('8', t), true), '8')
    assert.equal(appKey(key('i', t), true), null)
  }
  assert.equal(appKey(key('1', md), true), '1') // the live-preview document binds no plain digit
  assert.equal(appKey(key('1', el(true)), true), null) // mdKeys: heading 1
  assert.equal(appKey(key('6', el(true)), true), null)
  assert.equal(appKey(key('7', el(true)), true), '7')
  assert.equal(appKey(key(',', md, { shiftKey: true }), true), null)
  assert.equal(appKey(key(',', md, { ctrlKey: true }), true), null) // wrong-platform modifier still refused
  assert.equal(appKey(key('1', md, { metaKey: false, ctrlKey: true }), false), '1')
})
