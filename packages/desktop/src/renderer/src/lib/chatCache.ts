import type { Entry } from '@boathouse/protocol'
import { mergeEntries } from './entries'
import { scoped } from './workspace'

/** Recent chats, newest last: switching Bots renders from here at once, then revalidates. */
export interface ChatSnap { entries: Entry[]; hasMore: boolean; hasPrev: boolean; scrollTop: number; atBottom: boolean; fetchedAt: number }

const MAX_CHATS = 12
const MAX_ENTRIES = 400 // per chat in memory: a long chat streams into the cache while hidden without growing it unbounded
const PERSIST_ENTRIES = 50
const PERSIST_BYTES = 1_500_000
const KEY = 'boathouse.chatCache'
const FRESH_MS = 30_000

let mem = new Map<string, ChatSnap>()
let hydrated = false
let sealed = false // forgetChats: nothing more is kept for the next run
let timer: ReturnType<typeof setTimeout> | undefined
const inflight = new Set<string>()
const pinned = new Map<string, number>() // chats on screen: never evicted

/** Scoped to the server this run uses; local keeps the plain key, so entries saved before this stay local. */
export const chatKey = (agentId: string, sessionId: string) => scoped(`${agentId}:${sessionId}`)

function hydrate() {
  if (hydrated) return
  hydrated = true
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, { e: Entry[]; m: boolean; p: boolean }>
    const live = mem
    mem = new Map()
    for (const [k, v] of Object.entries(raw)) if (Array.isArray(v.e)) mem.set(k, { entries: v.e, hasMore: !!v.m, hasPrev: !!v.p, scrollTop: 0, atBottom: true, fetchedAt: 0 })
    for (const [k, v] of live) mem.set(k, v)
  } catch { /* no storage or bad JSON: start empty */ }
}

function persist() {
  timer = undefined
  if (sealed) return
  try {
    const out: Record<string, unknown> = {}
    for (const [k, s] of mem) out[k] = { e: s.entries.slice(-PERSIST_ENTRIES), m: s.hasMore || s.entries.length > PERSIST_ENTRIES, p: s.hasPrev }
    let s = JSON.stringify(out)
    for (const k of Object.keys(out)) { if (s.length <= PERSIST_BYTES) break; delete out[k]; s = JSON.stringify(out) } // oldest first
    localStorage.setItem(KEY, s)
  } catch { /* quota or private mode */ }
}

function evict() {
  for (const k of mem.keys()) { if (mem.size <= MAX_CHATS) break; if (!pinned.has(k)) mem.delete(k) } // oldest first, skipping what is on screen
}

/** Mark a chat as on screen (ref-counted: split tiles can show several). Returns the unpin. */
export function pinChat(key: string): () => void {
  pinned.set(key, (pinned.get(key) ?? 0) + 1)
  return () => { const n = (pinned.get(key) ?? 1) - 1; if (n > 0) pinned.set(key, n); else pinned.delete(key); evict() }
}

/** An entry from the always-open global stream. Only chats already cached take it (a partial chat must not look loaded); no LRU touch, so a busy hidden Bot cannot push out the chats the owner opened. */
export function applyLive(key: string, entry: Entry) {
  hydrate()
  const s = mem.get(key)
  if (!s) return
  const entries = mergeEntries(s.entries, [entry])
  if (entries === s.entries) return // older or duplicate update
  const over = entries.length > MAX_ENTRIES
  s.entries = over ? entries.slice(-MAX_ENTRIES) : entries
  if (over) s.hasMore = true
  if (!timer) timer = setTimeout(persist, 800)
}

export function getChat(key: string): ChatSnap | undefined {
  hydrate()
  const s = mem.get(key)
  if (s) { mem.delete(key); mem.set(key, s) } // LRU touch
  return s
}

/** Store entries for a chat. `fresh` marks them as just fetched from the server. */
export function putChat(key: string, p: { entries: Entry[]; hasMore: boolean; hasPrev: boolean }, fresh = false) {
  hydrate()
  const prev = mem.get(key)
  mem.delete(key)
  const over = p.entries.length > MAX_ENTRIES
  mem.set(key, { scrollTop: 0, atBottom: true, ...prev, ...p, ...(over ? { entries: p.entries.slice(-MAX_ENTRIES), hasMore: true } : {}), fetchedAt: fresh ? Date.now() : prev?.fetchedAt ?? 0 })
  evict()
  if (!timer) timer = setTimeout(persist, 800)
}

/** Cheap, in-memory only; called from onScroll. */
export function saveScroll(key: string, scrollTop: number, atBottom: boolean) {
  const s = mem.get(key)
  if (s) { s.scrollTop = scrollTop; s.atBottom = atBottom }
}

/**
 * May what was `held` when the page was asked for stay beside it? `gap`: no, start over from the page, with only what arrived in `cur` since. Two reasons:
 * - A full page that starts after everything held leaves a hole no pager fills.
 * - The page is the newest rows whole, so a held one from its range that it lacks is from other data: the server runs on an earlier backup now, or is back from one. With `reset` (the server said to load
 *   everything again) so is a held row that is newer than the page's copy; without, the page may just have been read a moment earlier.
 */
export function dropGap(held: Entry[] | undefined, cur: Entry[], page: Entry[], pageSize: number, reset = false): { entries: Entry[]; gap: boolean } {
  if (!held?.length) return { entries: cur, gap: false }
  const from = page[0]?.seq ?? -Infinity, got = new Map(page.map((e) => [e.entryId, e.updatedSeq]))
  const gap = (page.length >= pageSize && held.every((e) => e.seq < from)) || held.some((e) => e.seq >= from && (!got.has(e.entryId) || (reset && e.updatedSeq > got.get(e.entryId)!)))
  if (!gap) return { entries: cur, gap }
  const old = new Map(held.map((e) => [e.entryId, e.updatedSeq]))
  return { entries: cur.filter((e) => e.seq >= from && old.get(e.entryId) !== e.updatedSeq), gap }
}

/** Warm a chat (sidebar hover). Merges into whatever is cached; skips when fresh or already loading. */
export async function prefetchChat(agentId: string, sessionId: string, fetchPage: () => Promise<{ entries: Entry[] }>, pageSize = 100) {
  const key = chatKey(agentId, sessionId)
  const c = getChat(key)
  if ((c && Date.now() - c.fetchedAt < FRESH_MS) || inflight.has(key)) return
  inflight.add(key)
  const held = c?.entries
  try {
    const r = await fetchPage()
    const cur = getChat(key)
    const { entries, gap } = dropGap(held, cur?.entries ?? [], r.entries, pageSize)
    putChat(key, { entries: mergeEntries(entries, r.entries), hasMore: !gap && cur?.entries[0] && r.entries[0] && cur.entries[0].seq < r.entries[0].seq ? cur.hasMore : r.entries.length >= pageSize, hasPrev: gap ? false : cur?.hasPrev ?? false }, true)
  } catch { /* best effort */ } finally { inflight.delete(key) }
}

/** The app is about to start again on other data (an earlier backup): without this its chats would show as they are now until the first page is there. */
export function forgetChats() {
  sealed = true
  mem = new Map()
  hydrated = true
  try { localStorage.removeItem(KEY) } catch { /* no storage */ }
}

/** Test hook. */
export function resetChatCache() { mem = new Map(); pinned.clear(); hydrated = sealed = false; if (timer) clearTimeout(timer); timer = undefined; inflight.clear() }
export const flushChatCache = () => { if (timer) clearTimeout(timer); persist() }
