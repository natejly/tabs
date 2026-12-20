// Per-chat unsent composer text: in memory, mirrored to localStorage so it survives a reload.
// ponytail: text only; attachments upload on add and are not restored.
import { serverScoped as scoped } from './workspace' // not window-scoped: a pop-out window shares its chat's draft

const KEY = 'boathouse.drafts'
const mem = new Map<string, string>()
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
    mem.clear(); for (const [k, v] of all) mem.set(k, v)
  } catch { /* no storage */ }
}

export function getDraft(id: string): string { load(); return mem.get(scoped(id)) ?? '' }

export function setDraft(id: string, text: string): void {
  loaded = true; read() // another window may have written since: start from storage, never overwrite its drafts
  const k = scoped(id) // a chat id can exist on both servers: each keeps its own draft
  mem.delete(k) // a re-set moves to the end: the map's order is edit order, newest last
  if (text) mem.set(k, text)
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(mem))) } catch { /* quota or no storage */ }
  subs.forEach((f) => f())
}

const subs = new Set<() => void>()
/** Runs `fn` after every draft change; returns the unsubscribe. */
export const subscribeDrafts = (fn: () => void): (() => void) => { subs.add(fn); return () => { subs.delete(fn) } }

/** Test hook: forget the in-memory copy so the next read goes back to storage. */
export function resetDraftsCache(): void { mem.clear(); loaded = false }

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
