import assert from 'node:assert/strict'
import { test } from 'node:test'
import { history, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { accepted, blockWidgets, ghostField, programmatic, setGhost } from '../renderer/src/plugins/inline-complete/ghostState'
import { firstWord } from '../renderer/src/plugins/inline-complete/words'

const mk = (doc: string, anchor = doc.length) => EditorState.create({ doc, selection: { anchor }, extensions: [history(), ghostField, blockWidgets] })

test('the field sets, trims and clears', () => {
  let s = mk('hello')
  assert.equal(s.field(ghostField), null)
  s = s.update({ effects: setGhost.of({ pos: 5, text: ' world' }) }).state
  assert.deepEqual(s.field(ghostField), { pos: 5, text: ' world' })
  s = s.update({ effects: setGhost.of({ pos: 5, text: 'orld' }) }).state
  assert.equal(s.field(ghostField)!.text, 'orld')
  s = s.update({ changes: { from: 5, insert: 'x' } }).state
  assert.equal(s.field(ghostField), null, 'a document change clears it')
})

test('a selection move clears it; a same-transaction effect keeps it', () => {
  let s = mk('hello').update({ effects: setGhost.of({ pos: 5, text: ' w' }) }).state
  assert.equal(s.update({ selection: { anchor: 2 } }).state.field(ghostField), null)
  const kept = s.update({ changes: { from: 5, insert: ' ' }, selection: { anchor: 6 }, effects: setGhost.of({ pos: 6, text: 'w' }), annotations: accepted.of(true) }).state
  assert.deepEqual(kept.field(ghostField), { pos: 6, text: 'w' })
})

test('an accepting transaction inserts plain text as one input.complete history event', () => {
  let s = mk('hello').update({ effects: setGhost.of({ pos: 5, text: ' <b>world</b>' }) }).state
  s = s.update({ changes: { from: 5, insert: ' <b>world</b>' }, selection: { anchor: 18 }, effects: setGhost.of(null), annotations: accepted.of(true), userEvent: 'input.complete' }).state
  assert.equal(s.doc.toString(), 'hello <b>world</b>', 'inserted literally')
  assert.equal(s.field(ghostField), null)
  let out = s
  undo({ state: s, dispatch: (tr) => { out = tr.state } })
  assert.equal(out.doc.toString(), 'hello', 'one undo removes all of it')
})

test('a change made by code is told from typing by its missing user event', () => {
  const s = mk('hello').update({ effects: setGhost.of({ pos: 5, text: ' w' }) }).state
  assert.equal(programmatic([s.update({ changes: { from: 0, to: 5, insert: 'x' } })]), true)
  assert.equal(programmatic([s.update({ changes: { from: 5, insert: ' ' }, userEvent: 'input.type' })]), false)
  assert.equal(programmatic([s.update({ changes: { from: 5, insert: 'x' }, userEvent: 'input.paste' })]), false)
  assert.equal(programmatic([s.update({ selection: { anchor: 1 } })]), false, 'a selection move is not a document change')
})

test('the block widget exists only for a multi-line ghost, after the caret line', () => {
  const some = (s: EditorState) => { let n = 0; s.field(blockWidgets).between(0, s.doc.length, () => { n++ }); return n }
  const one = mk('a\nb').update({ effects: setGhost.of({ pos: 3, text: ' x' }) }).state
  assert.equal(some(one), 0)
  const three = mk('a\nb').update({ effects: setGhost.of({ pos: 3, text: ' x\ny\nz' }) }).state
  assert.equal(some(three), 1)
  assert.equal(three.field(blockWidgets).iter().from, 3)
})

test('word accept: a word and the space after it', () => {
  assert.equal(firstWord('hello world'), 'hello ')
  assert.equal(firstWord(' hello world'), ' hello ')
  assert.equal(firstWord('foo.bar baz'), 'foo')
  assert.equal(firstWord('end', null), 'end')
  assert.equal(firstWord('foo.bar baz', null), 'foo')
  assert.equal(firstWord('hello world', null), 'hello ')
  assert.equal(firstWord('...rest', null), '...')
})

test('word accept: CJK takes a segment, not the whole line', () => {
  const text = '日本語のテキスト'
  for (const w of [firstWord(text), firstWord(text, null)]) {
    assert.ok(w.length > 0 && w.length < text.length, w)
    assert.ok(text.startsWith(w))
  }
  assert.equal(firstWord(text, null), '日本語')
})
