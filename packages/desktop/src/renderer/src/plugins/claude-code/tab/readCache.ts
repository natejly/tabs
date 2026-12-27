import type { CodeSession } from '@boathouse/protocol'
import { keyedCache, type KeyedCache } from '../../../lib/keyedCache'

// What a coding tab last read from the server, so a tab shown again (closed and reopened, a view beside it, Details opening) paints at once and refreshes behind.
// Every store is bounded (LRU, 24 sessions) and expires after 30 minutes, so nothing old reads as live; a 404 drops the entry. usePoll revalidates on mount and whenever the tab comes to the front.
const stores: KeyedCache<never>[] = []
/** One bounded store of per-session reads. */
export function sessionReads<T>(): KeyedCache<T> {
  const c = keyedCache<T>({ max: 24, ttlMs: 30 * 60_000 })
  stores.push(c as KeyedCache<never>)
  return c
}
/** `GET session?pages=1` (the tab) and `GET session` (a view beside it) differ in shape, so each has its own store. */
export const tabSessionCache = sessionReads<CodeSession>()
const viewReads = sessionReads<CodeSession>()
/** A view opened beside a session the tab has just read starts from that record instead of "Loading…". */
export const viewSessionCache: KeyedCache<CodeSession> = Object.assign(Object.create(viewReads) as KeyedCache<CodeSession>, { get: (id: string) => viewReads.get(id) ?? tabSessionCache.get(id) })
/** A session was deleted or is gone: forget everything read for it (keys start with the session id). */
export const forgetSession = (id: string): void => { for (const c of stores) c.deleteWhere((k) => k === id || k.startsWith(`${id}:`)) }
