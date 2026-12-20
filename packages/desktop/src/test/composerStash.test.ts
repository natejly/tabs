import assert from 'node:assert/strict'
import { test } from 'node:test'

const store = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
const { pushStash, listStash, takeStash, resetStashCache, stashCount, STASH_MAX, STASH_FILE_TTL, isStashKey } = await import('../renderer/src/lib/composerStash')
const doc = { id: 'd1', name: 'a.pdf', kind: 'pdf' as const, size: 1 }

test('stash: empty drafts are refused, newest first, 100 cap drops the oldest, survives a reload', () => {
  assert.equal(pushStash({ text: '  ' }), false)
  for (let i = 0; i < STASH_MAX + 2; i++) pushStash({ text: `p${i}` }, i)
  assert.equal(stashCount(), STASH_MAX)
  resetStashCache()
  assert.equal(listStash()[0]!.text, `p${STASH_MAX + 1}`)
  assert.equal(listStash().at(-1)!.text, 'p2')
})

test('stash: files older than a day are dropped on take and counted', () => {
  resetStashCache(); store.clear()
  pushStash({ text: 'x', docs: [doc] }, 1000); pushStash({ text: 'y', docs: [doc] }, 2000)
  const [y, x] = listStash()
  assert.deepEqual(takeStash(y!.id, 2000 + 1000)!.expired, 0)
  const r = takeStash(x!.id, 1000 + STASH_FILE_TTL + 1)!
  assert.equal(r.expired, 1); assert.equal(r.draft.docs, undefined); assert.equal(r.draft.text, 'x')
  assert.equal(stashCount(), 0)
})

test('isStashKey is plain ⌘S', () => {
  const k = { key: 's', shiftKey: false, metaKey: true, ctrlKey: false, altKey: false }
  assert.equal(isStashKey(k, true), true); assert.equal(isStashKey({ ...k, shiftKey: true }, true), false); assert.equal(isStashKey(k, false), false)
})
