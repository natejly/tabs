// Per-chat unsent composer text: in memory, mirrored to localStorage so it survives a reload.
// ponytail: text only; attachments upload on add and are not restored.
import { serverScoped as scoped } from './workspace' // not window-scoped: a pop-out window shares its chat's draft
import { pushStash, stashCount, STASH_MAX } from './composerStash'

/** A draft not edited for this long leaves the "Unsent drafts" list; its words move to the prompt stash, so nothing typed is lost. */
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
  expireDrafts()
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

/** Moves this server's stale drafts to the stash. One the stash cannot take without dropping an older entry stays where it is. Returns how many went. */
export function expireDrafts(now = Date.now()): number {
  loaded = true; read()
  const base = scoped('')
  let n = 0
  for (const [k, text] of [...mem]) {
    if (!k.startsWith(base) || now - (at.get(k) ?? now) < DRAFT_TTL) continue
    if (text.trim() && (stashCount() >= STASH_MAX || !pushStash({ text }, now))) continue
    mem.delete(k); at.delete(k); n++
  }
  save() // also keeps the first stamp of an old draft
  if (n) subs.forEach((f) => f())
  return n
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

const boxes = new Set<(id: string, from: string, to: string) => void>()
/** A change made from outside the message box (words sent, discarded, brought back): the store and an open box follow, unless either holds other words by now. */
export function replaceDraft(id: string, from: string, to: string): void {
  if (getDraft(id) === from) setDraft(id, to)
  else if (to) pushStash({ text: to }) // newer words are in the box: the ones brought back wait in the stash
  boxes.forEach((f) => f(id, from, to))
}
export const onDraftReplaced = (fn: (id: string, from: string, to: string) => void): (() => void) => { boxes.add(fn); return () => { boxes.delete(fn) } }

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
