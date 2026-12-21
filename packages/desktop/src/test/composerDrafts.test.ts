import assert from 'node:assert/strict'
import { test } from 'node:test'

const store = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
const { getDraft, setDraft, resetDraftsCache } = await import('../renderer/src/lib/composerDrafts')

test('drafts are per chat, clear on empty, and survive a reload', () => {
  setDraft('a', 'hello'); setDraft('b', 'world')
  assert.equal(getDraft('a'), 'hello')
  assert.equal(getDraft('b'), 'world')
  resetDraftsCache() // simulated reload
  assert.equal(getDraft('a'), 'hello')
  setDraft('a', '')
  resetDraftsCache()
  assert.equal(getDraft('a'), '')
  assert.equal(getDraft('b'), 'world')
})

test('listDrafts: only the prefix, newest edit first, blanks left out; subscribers hear changes', async () => {
  const { listDrafts, subscribeDrafts } = await import('../renderer/src/lib/composerDrafts')
  resetDraftsCache()
  setDraft('x', 'bot draft'); setDraft('code:1', 'one'); setDraft('code:2', 'two'); setDraft('code:1', 'one again')
  assert.deepEqual(listDrafts('code:').map((d) => d.id), ['1', '2'])
  let n = 0
  const off = subscribeDrafts(() => n++)
  setDraft('code:2', ''); off(); setDraft('code:3', 'three')
  assert.equal(n, 1)
  assert.deepEqual(listDrafts('code:').map((d) => d.id), ['3', '1'])
})

test('a draft written by another window is kept, not overwritten, by this one', () => {
  resetDraftsCache()
  setDraft('p', 'mine')
  store.set('boathouse.drafts', JSON.stringify({ ...JSON.parse(store.get('boathouse.drafts')!), q: 'other window' })) // a pop-out wrote q
  setDraft('p', 'mine2')
  assert.equal(getDraft('q'), 'other window')
  assert.equal(getDraft('p'), 'mine2')
})
