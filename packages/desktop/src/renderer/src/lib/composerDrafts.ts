// Per-chat unsent composer text: in memory, mirrored to localStorage so it survives a reload.
// ponytail: text only; attachments upload on add and are not restored.
import { onThisServer, serverScoped as scoped } from './workspace' // not window-scoped: a pop-out window shares its chat's draft
import { pushStash } from './composerStash'

/** A draft not edited for this long is deleted the next time the "Unsent drafts" list shows. */
export const DRAFT_TTL = 7 * 86_400_000
const KEY = 'boathouse.drafts'
const AT_KEY = 'boathouse.drafts.at'
const mem = new Map<string, string>()
const at = new Map<string, number>() // last edit per draft; one saved before this existed is stamped when first read
let loaded = false

const load = () => {
  if (loaded) return
  loaded = true
  read()
}
/** Replaces the in-memory copy with storage's; unchanged when storage cannot be read. */
const read = () => {
  try {
    const all = Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>).filter(([, v]) => typeof v === 'string')
    const stamps = JSON.parse(localStorage.getItem(AT_KEY) ?? '{}') as Record<string, number>
    mem.clear(); at.clear()
    for (const [k, v] of all) { mem.set(k, v); at.set(k, typeof stamps[k] === 'number' ? stamps[k] : Date.now()) }
  } catch { /* no storage */ }
}
const save = () => {
  try { localStorage.setItem(AT_KEY, JSON.stringify(Object.fromEntries(at))); localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(mem))) } catch { /* quota or no storage */ } // stamps first: another window reloads on KEY
}

/** Deletes this server's stale drafts and returns them, so the caller can offer them back. Blank ones go unreported, and one in an open box stays. */
export function expireDrafts(now = Date.now()): { id: string; text: string }[] {
  loaded = true; read()
  const base = scoped('')
  const gone: { id: string; text: string }[] = []
  for (const [k, text] of [...mem]) {
    if (!onThisServer(k) || boxes.has(k.slice(base.length)) || now - (at.get(k) ?? now) < DRAFT_TTL) continue
    mem.delete(k); at.delete(k)
    if (text.trim()) gone.push({ id: k.slice(base.length), text })
  }
  save() // also keeps the first stamp of an old draft
  if (gone.length) subs.forEach((f) => f())
  return gone
}

/** Its chat was deleted: the words go with it, from the store and from an open box. */
export function dropDraft(id: string): void {
  const text = getDraft(id)
  if (text) replaceDraft(id, text, '')
}

export function getDraft(id: string): string { load(); return mem.get(scoped(id)) ?? '' }

export function setDraft(id: string, text: string): void {
  loaded = true; read() // another window may have written since: start from storage, never overwrite its drafts
  const k = scoped(id) // a chat id can exist on both servers: each keeps its own draft
  const edited = mem.get(k) === text ? at.get(k)! : Date.now() // a composer saves on mount too: only new words count as an edit
  mem.delete(k); at.delete(k) // a re-set moves to the end: the map's order is edit order, newest last
  if (text) { mem.set(k, text); at.set(k, edited) }
  save()
  subs.forEach((f) => f())
}

const boxes = new Map<string, Set<(from: string, to: string) => void>>() // the open message boxes, by chat
/** Showing a draft counts as using it: it gets a fresh week. */
const touch = (id: string) => {
  loaded = true; read()
  const k = scoped(id)
  if (!mem.has(k)) return
  at.set(k, Date.now())
  save()
}
/** A change made from outside the message box (words sent, discarded, brought back): the store and an open box follow, unless either holds other words by now. */
export function replaceDraft(id: string, from: string, to: string): void {
  if (getDraft(id) === from) setDraft(id, to)
  else if (to) pushStash({ text: to }) // newer words are in the box: the ones brought back wait in the stash
  boxes.get(id)?.forEach((f) => f(from, to))
}
/** An open message box for chat `id`. While it is open its draft never expires, here or (by the daily touch) from another window. */
export function onDraftReplaced(id: string, fn: (from: string, to: string) => void): () => void {
  const set = boxes.get(id) ?? new Set()
  boxes.set(id, set.add(fn))
  touch(id)
  const daily = setInterval(() => touch(id), 86_400_000) // a pop-out can stay open past the week
  return () => { clearInterval(daily); set.delete(fn); if (!set.size) boxes.delete(id) }
}

const subs = new Set<() => void>()
/** Runs `fn` after every draft change; returns the unsubscribe. */
export const subscribeDrafts = (fn: () => void): (() => void) => { subs.add(fn); return () => { subs.delete(fn) } }

/** Test hook: forget the in-memory copy so the next read goes back to storage. */
export function resetDraftsCache(): void { mem.clear(); at.clear(); loaded = false }

/** Every unsent draft whose id starts with `prefix`, newest edit first, for this server (the sidebar's "Unsent drafts"). The id has the prefix stripped. */
export function listDrafts(prefix: string): { id: string; text: string }[] {
  load()
  const base = scoped(prefix)
  return [...mem.entries()].filter(([k, v]) => k.startsWith(base) && v.trim()).map(([k, text]) => ({ id: k.slice(base.length), text })).reverse()
}

// Another window of the app (a pop-out) changed the drafts: take its copy and tell the subscribers.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => { if (e.key !== KEY) return; loaded = true; read(); subs.forEach((f) => f()) })
}
