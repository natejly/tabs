import type { CodeSession } from '@boathouse/protocol'

/** A session this fresh counts as "just started"; older ones (a reload, a long history) never pull a tab. */
export const FRESH_MS = 20_000

export const isFresh = (s: Pick<CodeSession, 'startedAt' | 'createdAt'>, now: number): boolean => now - (s.startedAt ?? s.createdAt) <= FRESH_MS

/**
 * Sessions to open now: the open Bot's own, Bot-started, live, just started, not opened by this window before. Marks them opened (once per session).
 * `since`: the last look. One that started after it opens however long ago that was, finished or not: nobody looks while the window is hidden.
 */
export function pickAutoOpen(list: readonly CodeSession[], agentId: string | null, opened: Set<string>, now: number, since = now): CodeSession[] {
  if (!agentId) return []
  const out = list.filter((s) => s.agentId === agentId && s.origin !== 'user' && !opened.has(s.id) && ((s.live && isFresh(s, now)) || (!!s.startedAt && s.startedAt > since)))
  for (const s of out) opened.add(s.id)
  return out
}

/** What a session looked like at the last look: a panel opens only for something newer than this (a closed panel stays closed until then). */
export interface Seen { turns: number; diff: string; pr: string }
export type Proactive = { id: string; panel: 'diff' | 'pr' }

/**
 * "Open panels proactively": panels to open now. A session with a tab open that finished a turn with edits gets Diff; a new pull request gets PR.
 * First sight only records. A panel the owner picked meanwhile (`owner(id)`) is refused, and that change still counts as seen, so it is not retried.
 */
export function pickProactive(list: readonly CodeSession[], seen: Map<string, Seen>, hasTab: (id: string) => boolean, owner: (id: string) => boolean): Proactive[] {
  const out: Proactive[] = []
  for (const s of list) {
    const now: Seen = { turns: s.turns, diff: s.files.join('\n'), pr: s.result?.pr?.url ?? '' }
    const was = seen.get(s.id)
    seen.set(s.id, now)
    if (!was || !hasTab(s.id) || s.vcs === 'none' || owner(s.id)) continue
    if (now.turns > was.turns && now.diff && now.diff !== was.diff) out.push({ id: s.id, panel: 'diff' })
    if (now.pr && now.pr !== was.pr) out.push({ id: s.id, panel: 'pr' })
  }
  return out
}
