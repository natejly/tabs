import type { CodeSession } from '@boathouse/protocol'

/** A session this fresh counts as "just started"; older ones (a reload, a long history) never pull a tab. */
export const FRESH_MS = 20_000

/** Sessions to open now: the open Bot's own, Bot-started, live, just started, not opened by this window before. Marks them opened (once per session). */
export function pickAutoOpen(list: readonly CodeSession[], agentId: string | null, opened: Set<string>, now: number): CodeSession[] {
  if (!agentId) return []
  const out = list.filter((s) => s.agentId === agentId && s.origin !== 'user' && s.live && !opened.has(s.id) && now - (s.startedAt ?? s.createdAt) <= FRESH_MS)
  for (const s of out) opened.add(s.id)
  return out
}
