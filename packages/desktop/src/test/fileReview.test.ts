import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askPrompt, langOf, clearDrafts, draftKey, editState, findDraft, lineRange, putDraft, reviewRange } from '../renderer/src/lib/fileReview'

const v = (version: number, author: string) => ({ version, author })

test('review waits only for a trailing Bot change, compared with what the owner last saw', () => {
  assert.equal(reviewRange([v(1, 'agent')], 0), null) // a Bot-made v1 has nothing before it
  assert.deepEqual(reviewRange([v(2, 'agent'), v(1, 'owner')], 0), { from: 1, to: 2, changes: 1 })
  assert.equal(reviewRange([v(2, 'owner'), v(1, 'agent')], 0), null) // the owner wrote last
  // several Bot writes in a row: one change set, from the owner's last version
  assert.deepEqual(reviewRange([v(1, 'owner'), v(2, 'agent'), v(3, 'agent'), v(4, 'agent')], 0), { from: 1, to: 4, changes: 3 })
  // marked Reviewed inside the run: only what came after
  assert.deepEqual(reviewRange([v(1, 'owner'), v(2, 'agent'), v(3, 'agent'), v(4, 'agent')], 3), { from: 3, to: 4, changes: 1 })
  assert.equal(reviewRange([v(1, 'owner'), v(2, 'agent')], 2), null) // Reviewed: Keep
  assert.equal(reviewRange([v(1, 'owner'), v(2, 'agent')], 9), null)
  assert.equal(reviewRange([], 0), null)
  assert.equal(reviewRange([v(5, 'agent'), v(4, 'agent')], 0), null) // the base version is no longer kept
})

test('editor state: a Bot version while there are unsaved edits is a conflict, otherwise it is simply adopted', () => {
  assert.equal(editState({ dirty: true, baseVersion: 3, serverVersion: 3 }), 'ok')
  assert.equal(editState({ dirty: false, baseVersion: 3, serverVersion: 4 }), 'adopt')
  assert.equal(editState({ dirty: true, baseVersion: 3, serverVersion: 4 }), 'conflict')
})

function mem() {
  const m = new Map<string, string>()
  return {
    m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => void m.set(k, x), removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size },
  }
}

test('unsaved text is kept per file and base version, dropped when it matches the saved text, newest base wins', () => {
  const s = mem()
  putDraft(s, 'f1', 3, 'mine', 'saved')
  putDraft(s, 'f1', 2, 'older', 'saved')
  putDraft(s, 'f2', 9, 'other file', 'saved')
  assert.equal(s.getItem(draftKey('f1', 3)), 'mine')
  assert.deepEqual(findDraft(s, 'f1'), { base: 3, text: 'mine' })
  assert.deepEqual(findDraft(s, 'f2'), { base: 9, text: 'other file' })
  assert.equal(findDraft(s, 'f'), null) // a prefix of an id is not the id
  putDraft(s, 'f1', 3, 'saved', 'saved')
  assert.deepEqual(findDraft(s, 'f1'), { base: 2, text: 'older' })
  clearDrafts(s, 'f1')
  assert.equal(findDraft(s, 'f1'), null)
  assert.ok(findDraft(s, 'f2'))
})

test('blocked storage never throws', () => {
  const bad = { getItem() { throw new Error('x') }, setItem() { throw new Error('x') }, removeItem() { throw new Error('x') }, key() { throw new Error('x') }, length: 1 }
  assert.doesNotThrow(() => { putDraft(bad, 'f', 1, 'a', 'b'); clearDrafts(bad, 'f') })
  assert.equal(findDraft(bad, 'f'), null)
  assert.doesNotThrow(() => putDraft(undefined, 'f', 1, 'a', 'b'))
})

test('line range of a selection, and the ask prompt', () => {
  const t = 'one\ntwo\nthree\n'
  assert.deepEqual(lineRange(t, 0, 3), { from: 1, to: 1 })
  assert.deepEqual(lineRange(t, 2, 6), { from: 1, to: 2 })
  assert.deepEqual(lineRange(t, 4, 8), { from: 2, to: 2 }) // "two" + its newline does not reach line 3
  assert.deepEqual(lineRange(t, 4, 9), { from: 2, to: 3 })
  assert.deepEqual(lineRange(t, 5, 5), { from: 2, to: 2 })
  assert.deepEqual(lineRange(t, 9, 4), { from: 2, to: 3 }) // backwards selection
  assert.equal(askPrompt({ name: 'a.ts', version: 3, from: 4, to: 4, ask: ' rename it ' }), 'a.ts v3, line 4: rename it')
  assert.equal(askPrompt({ name: 'a.ts', version: 3, from: 4, to: 9, ask: 'x' }), 'a.ts v3, lines 4-9: x')
})

test('language by extension', () => {
  assert.deepEqual(['a.TS', 'x/b.json', 'Makefile', 'c.html', 'notes.md', 'z.unknown'].map(langOf), ['typescript', 'json', '', 'xml', 'markdown', ''])
})
