import type { Entry } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatKey, dropGap, flushChatCache, getChat, prefetchChat, putChat, resetChatCache, saveScroll } from '../renderer/src/lib/chatCache'

const store = new Map<string, string>()
;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
const e = (n: number, updatedSeq = n): Entry => ({ seq: n, updatedSeq, entryId: `e${n}`, agentId: 'a', sessionId: 's', body: { kind: 'assistant_text', text: `t${n}`, streaming: false }, createdAt: n })
const snap = (...n: number[]) => ({ entries: n.map((x) => e(x)), hasMore: false, hasPrev: true })

test('chatCache: LRU keeps the 10 most recently used chats', () => {
  resetChatCache(); store.clear()
  for (let i = 0; i < 10; i++) putChat(chatKey(`a${i}`, 's'), snap(1))
  getChat('a0:s') // touch the oldest
  putChat(chatKey('a10', 's'), snap(1))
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
