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

test('a draft not edited for a week is deleted and handed back, not stashed; a fresh one stays', async () => {
  const { expireDrafts, onDraftReplaced, listStash, DRAFT_TTL } = await stale()
  setDraft('old', 'old words'); setDraft('new', 'new words'); setDraft('blank', '  ')
  age('old', DRAFT_TTL + 1000); age('blank', DRAFT_TTL + 1000)
  assert.equal(getDraft('old'), 'old words', 'reading alone deletes nothing: the list does, with an Undo')
  assert.deepEqual(expireDrafts(), [{ id: 'old', text: 'old words' }])
  resetDraftsCache()
  assert.equal(getDraft('old'), ''); assert.equal(getDraft('blank'), '')
  assert.equal(getDraft('new'), 'new words')
  assert.deepEqual(listStash(), [])
})

test('a draft in an open message box is not deleted, and opening one gives it a fresh week', async (t) => {
  const { expireDrafts, onDraftReplaced, DRAFT_TTL } = await stale()
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() })
  setDraft('open', 'on screen')
  age('open', DRAFT_TTL + 1000)
  const heard: string[] = []
  const off = onDraftReplaced('open', (from, to) => heard.push(`${from}>${to}`))
  assert.deepEqual(expireDrafts(), [])
  // another window has no box for it: the stamp is what keeps it there, however long this one stays open
  const stamp = () => (JSON.parse(store.get('boathouse.drafts.at')!) as Record<string, number>).open!
  assert.equal(stamp(), Date.now())
  t.mock.timers.tick(DRAFT_TTL * 2)
  assert.ok(Date.now() - stamp() < 86_400_000 + 1)
  assert.deepEqual(expireDrafts(Date.now() + DRAFT_TTL * 2), [])
  assert.deepEqual(heard, [])
  off()
  assert.deepEqual(expireDrafts(Date.now() + DRAFT_TTL * 2), [{ id: 'open', text: 'on screen' }])
})

test('saving the same words again is not an edit', async () => {
  const { expireDrafts, DRAFT_TTL } = await stale()
  setDraft('a', 'same')
  age('a', DRAFT_TTL - 1000)
  setDraft('a', 'same') // the composer mounting
  assert.equal(expireDrafts(Date.now() + 2000).length, 1)
})

test('a draft saved before drafts had dates is dated on first read, not deleted', async () => {
  const { expireDrafts, DRAFT_TTL } = await stale()
  store.set('boathouse.drafts', JSON.stringify({ legacy: 'kept' }))
  assert.deepEqual(expireDrafts(), [])
  assert.equal(getDraft('legacy'), 'kept')
  assert.equal(expireDrafts(Date.now() + DRAFT_TTL + 1000).length, 1, 'and ages from then')
})

test('dropDraft forgets a deleted chat’s words, and leaves the others', async () => {
  const { dropDraft, listStash } = await stale()
  setDraft('gone', 'words'); setDraft('kept', 'other')
  dropDraft('gone'); dropDraft('never')
  resetDraftsCache()
  assert.equal(getDraft('gone'), ''); assert.equal(getDraft('kept'), 'other')
  assert.deepEqual(listStash(), [])
})

test('replaceDraft changes only the words it was told about, and never drops the ones it brings back', async () => {
  const { replaceDraft, onDraftReplaced, listStash } = await stale()
  const heard: string[] = []
  const off = onDraftReplaced('a', (from, to) => heard.push(`${from}>${to}`))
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
