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
