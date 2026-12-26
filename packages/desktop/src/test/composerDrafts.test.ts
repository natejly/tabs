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

const stale = async () => {
  const m = await import('../renderer/src/lib/composerDrafts')
  const stash = await import('../renderer/src/lib/composerStash')
  store.clear(); resetDraftsCache(); stash.resetStashCache()
  return { ...m, ...stash }
}
const age = (id: string, ms: number) => { store.set('boathouse.drafts.at', JSON.stringify({ ...JSON.parse(store.get('boathouse.drafts.at')!), [id]: Date.now() - ms })); resetDraftsCache() }

test('a draft not edited for a week moves to the stash; a fresh one stays', async () => {
  const { expireDrafts, listStash, DRAFT_TTL } = await stale()
  setDraft('old', 'old words'); setDraft('new', 'new words')
  age('old', DRAFT_TTL + 1000)
  assert.equal(getDraft('old'), '', 'gone on the first read')
  assert.equal(getDraft('new'), 'new words')
  assert.deepEqual(listStash().map((e) => e.text), ['old words'], 'recoverable')
  assert.equal(expireDrafts(), 0)
})

test('saving the same words again is not an edit', async () => {
  const { expireDrafts, DRAFT_TTL } = await stale()
  setDraft('a', 'same')
  age('a', DRAFT_TTL - 1000)
  setDraft('a', 'same') // the composer mounting
  assert.equal(expireDrafts(Date.now() + 2000), 1)
})

test('a full stash keeps the draft rather than dropping a stashed prompt', async () => {
  const { expireDrafts, pushStash, listStash, DRAFT_TTL, STASH_MAX } = await stale()
  for (let i = 0; i < STASH_MAX; i++) pushStash({ text: `kept ${i}` })
  setDraft('a', 'words')
  assert.equal(expireDrafts(Date.now() + DRAFT_TTL + 1000), 0)
  assert.equal(getDraft('a'), 'words')
  assert.equal(listStash().at(-1)!.text, 'kept 0')
})

test('a draft saved before drafts had dates is dated on first read, not expired', async () => {
  const { expireDrafts, DRAFT_TTL } = await stale()
  store.set('boathouse.drafts', JSON.stringify({ legacy: 'kept' }))
  assert.equal(getDraft('legacy'), 'kept')
  assert.equal(expireDrafts(Date.now() + DRAFT_TTL + 1000), 1, 'and ages from then')
})

test('replaceDraft changes only the words it was told about, and never drops the ones it brings back', async () => {
  const { replaceDraft, onDraftReplaced, listStash } = await stale()
  const heard: string[] = []
  const off = onDraftReplaced((id, from, to) => heard.push(`${id}:${from}>${to}`))
  setDraft('a', 'sent words')
  replaceDraft('a', 'sent words', '')
  assert.equal(getDraft('a'), '')
  setDraft('a', 'typed since')
  replaceDraft('a', 'sent words', '')
  assert.equal(getDraft('a'), 'typed since')
  replaceDraft('a', '', 'brought back')
  assert.equal(getDraft('a'), 'typed since')
  assert.deepEqual(listStash().map((e) => e.text), ['brought back'])
  assert.equal(heard.length, 3)
  off()
})
