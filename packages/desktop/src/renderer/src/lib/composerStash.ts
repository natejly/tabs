// Prompt stash (T3's ⌘S): park the current draft with its files and chips, bring it back later. Global, in localStorage; never auto-deleted.
// Stashed uploads are only kept server-side for a day: past STASH_FILE_TTL a restore drops them and says so.
import type { AttachmentRef, CodeAttachmentRef, ImageInput } from '@boathouse/protocol'

export const STASH_MAX = 100
export const STASH_FILE_TTL = 24 * 3600_000
const KEY = 'boathouse.stash'

/** `docs`: uploaded files (a Bot's or a coding session's); `meta`: whatever chips the composer keeps beside the text (it reads them back itself). */
export interface StashDraft { text: string; docs?: (AttachmentRef | CodeAttachmentRef)[]; images?: ImageInput[]; meta?: unknown }
export interface StashEntry extends StashDraft { id: string; at: number }

let mem: StashEntry[] | null = null
const subs = new Set<() => void>()
const read = (): StashEntry[] => {
  if (!mem) { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; mem = Array.isArray(v) ? v.filter((e): e is StashEntry => !!e && typeof e.id === 'string' && typeof e.text === 'string') : [] } catch { mem = [] } }
  return mem
}
const write = (next: StashEntry[]): boolean => {
  const prev = mem
  mem = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { mem = prev; return false } // quota (pictures are big): keep what was there
  subs.forEach((f) => f())
  return true
}

/** Newest first. */
export const listStash = (): StashEntry[] => [...read()].reverse()
export const stashCount = (): number => read().length
export const subscribeStash = (fn: () => void): (() => void) => { subs.add(fn); return () => { subs.delete(fn) } }
/** Test hook: forget the in-memory copy. */
export const resetStashCache = (): void => { mem = null }

/** Parks a draft; at STASH_MAX the oldest goes. False: nothing to stash, or storage refused it. */
export function pushStash(d: StashDraft, now = Date.now()): boolean {
  if (!d.text.trim() && !d.docs?.length && !d.images?.length) return false
  const e: StashEntry = { id: `${now}-${Math.random().toString(36).slice(2, 8)}`, at: now, text: d.text, ...(d.docs?.length ? { docs: d.docs } : {}), ...(d.images?.length ? { images: d.images } : {}), ...(d.meta !== undefined ? { meta: d.meta } : {}) }
  return write([...read(), e].slice(-STASH_MAX))
}

/** Takes an entry out of the stash. `expired` counts the uploads that outlived the day (dropped from the draft). */
export function takeStash(id: string, now = Date.now()): { draft: StashDraft; expired: number } | null {
  const e = read().find((x) => x.id === id)
  if (!e) return null
  const old = now - e.at > STASH_FILE_TTL
  const { id: _id, at: _at, ...draft } = e
  if (old && draft.docs) delete draft.docs
  write(read().filter((x) => x.id !== id))
  return { draft, expired: old ? e.docs?.length ?? 0 : 0 }
}

export const clearStash = (): void => { write([]) }
export const isStashKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean): boolean =>
  !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)
