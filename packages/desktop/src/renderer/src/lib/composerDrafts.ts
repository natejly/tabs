// Per-chat unsent composer text: in memory, mirrored to localStorage so it survives a reload.
// ponytail: text only; attachments upload on add and are not restored.
import { scoped } from './workspace'

const KEY = 'boathouse.drafts'
const mem = new Map<string, string>()
let loaded = false

const load = () => {
  if (loaded) return
  loaded = true
  try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>)) if (typeof v === 'string') mem.set(k, v) } catch { /* no storage */ }
}

export function getDraft(id: string): string { load(); return mem.get(scoped(id)) ?? '' }

export function setDraft(id: string, text: string): void {
  load()
  const k = scoped(id) // a chat id can exist on both servers: each keeps its own draft
  if (text) mem.set(k, text); else mem.delete(k)
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(mem))) } catch { /* quota or no storage */ }
}

/** Test hook: forget the in-memory copy so the next read goes back to storage. */
export function resetDraftsCache(): void { mem.clear(); loaded = false }
