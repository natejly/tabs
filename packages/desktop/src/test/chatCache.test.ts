import type { Entry } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeEntries, maxUpdatedSeq } from '../renderer/src/lib/entries'
import { applyLive, chatKey, dropGap, pinChat, flushChatCache, getChat, prefetchChat, putChat, resetChatCache, saveScroll } from '../renderer/src/lib/chatCache'

const store = new Map<string, string>()
;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
const e = (n: number, updatedSeq = n): Entry => ({ seq: n, updatedSeq, entryId: `e${n}`, agentId: 'a', sessionId: 's', body: { kind: 'assistant_text', text: `t${n}`, streaming: false }, createdAt: n })
const snap = (...n: number[]) => ({ entries: n.map((x) => e(x)), hasMore: false, hasPrev: true })

test('chatCache: LRU keeps the 12 most recently used chats', () => {
  resetChatCache(); store.clear()
  for (let i = 0; i < 12; i++) putChat(chatKey(`a${i}`, 's'), snap(1))
  getChat('a0:s') // touch the oldest
  putChat(chatKey('a12', 's'), snap(1))
  assert.ok(getChat('a0:s'))
  assert.equal(getChat('a1:s'), undefined)
})

test('chatCache: persists last 50 entries and hydrates a cold start, with scroll kept in memory', () => {
  resetChatCache(); store.clear()
  putChat('a:s', { entries: Array.from({ length: 80 }, (_, i) => e(i + 1)), hasMore: false, hasPrev: true })
  saveScroll('a:s', 300, false)
  assert.equal(getChat('a:s')!.scrollTop, 300)
  flushChatCache()
  resetChatCache()
  const c = getChat('a:s')!
  assert.equal(c.entries.length, 50)
  assert.equal(c.entries[0]!.seq, 31)
  assert.equal(c.hasMore, true) // trimmed, so older pages exist
  assert.equal(c.hasPrev, true)
})

test('chatCache: prefetch merges into the cache instead of clobbering newer live entries, and skips when fresh', async () => {
  resetChatCache(); store.clear()
  putChat('a:s', { entries: [e(1), e(2, 9)], hasMore: false, hasPrev: false })
  let calls = 0
  const page = () => { calls++; return Promise.resolve({ entries: [e(1), e(2, 3), e(3)] }) }
  await prefetchChat('a', 's', page)
  const c = getChat('a:s')!
  assert.deepEqual(c.entries.map((x) => x.seq), [1, 2, 3])
  assert.equal(c.entries[1]!.updatedSeq, 9) // newer cached/live version wins
  await prefetchChat('a', 's', page)
  assert.equal(calls, 1)
})

test('chatCache: a full page newer than the whole cache drops the stale entries (no hole), keeps live ones', async () => {
  resetChatCache(); store.clear()
  putChat('a:s', { entries: [e(1), e(2)], hasMore: true, hasPrev: true })
  const page = [e(10), e(11), e(12)]
  const d = dropGap([e(1), e(2)], [e(1), e(2), e(12)], page, 3)
  assert.equal(d.gap, true)
  assert.deepEqual(d.entries.map((x) => x.seq), [12])
  assert.equal(dropGap([e(1), e(2)], [e(1)], [e(2), e(3)], 3).gap, false) // short page: the cache overlaps or is the whole chat
  await prefetchChat('a', 's', () => Promise.resolve({ entries: page }), 3)
  const c = getChat('a:s')!
  assert.deepEqual(c.entries.map((x) => x.seq), [10, 11, 12])
  assert.equal(c.hasMore, true)
  assert.equal(c.hasPrev, false)
})

test('chatCache: a pinned (visible) chat is never evicted; unpinning lets it go', () => {
  resetChatCache(); store.clear()
  putChat('a0:s', snap(1))
  const unpin = pinChat('a0:s')
  for (let i = 1; i <= 14; i++) putChat(`a${i}:s`, snap(1))
  assert.ok(getChat('a0:s'), 'pinned chat survives 14 newer chats')
  assert.equal(getChat('a1:s'), undefined)
  unpin()
  putChat('b:s', snap(1))
  for (let i = 0; i < 12; i++) putChat(`c${i}:s`, snap(1))
  assert.equal(getChat('a0:s'), undefined, 'evictable again once unpinned')
})

test('chatCache: entries per chat are capped, newest kept, hasMore set', () => {
  resetChatCache(); store.clear()
  putChat('a:s', { entries: Array.from({ length: 450 }, (_, i) => e(i + 1)), hasMore: false, hasPrev: false })
  const c = getChat('a:s')!
  assert.equal(c.entries.length, 400)
  assert.equal(c.entries[0]!.seq, 51)
  assert.equal(c.hasMore, true)
  applyLive('a:s', e(451))
  assert.equal(getChat('a:s')!.entries.length, 400)
  assert.equal(getChat('a:s')!.entries.at(-1)!.seq, 451)
})

test('chatCache: applyLive upserts into a cached chat only, ignores older updates, does not touch LRU order', () => {
  resetChatCache(); store.clear()
  applyLive('x:s', e(1))
  assert.equal(getChat('x:s'), undefined, 'an uncached chat is not created from a partial stream')
  putChat('a:s', snap(1, 2)); putChat('b:s', snap(1))
  applyLive('a:s', { ...e(2, 9), body: { kind: 'assistant_text', text: 'new', streaming: true } })
  applyLive('a:s', e(2, 5)) // older update of the same entry
  const c = getChat('a:s')!
  assert.equal(c.entries.length, 2)
  assert.equal(c.entries[1]!.updatedSeq, 9)
  for (let i = 0; i < 11; i++) putChat(`z${i}:s`, snap(1))
  assert.equal(getChat('b:s'), undefined) // b was oldest; applyLive on a did not rescue or push anything
})

test('chatCache: switch-back catch-up merges the replay idempotently on top of what streamed while hidden', () => {
  resetChatCache(); store.clear()
  putChat('a:s', snap(1, 2, 3)) // at hide: seq 3
  applyLive('a:s', e(4)); applyLive('a:s', e(5)) // streamed while hidden
  const cached = getChat('a:s')!.entries
  assert.equal(maxUpdatedSeq(cached), 5)
  // `since=5` replay: a newer update of 5, a brand-new 6, and stale duplicates of 3 and 4
  const replay = [e(3, 3), e(4, 4), e(5, 8), e(6)]
  const merged = mergeEntries(cached, replay)
  assert.deepEqual(merged.map((x) => x.seq), [1, 2, 3, 4, 5, 6])
  assert.equal(merged.find((x) => x.seq === 5)!.updatedSeq, 8)
  assert.equal(mergeEntries(merged, replay), merged, 'replaying again changes nothing (same array)')
})
