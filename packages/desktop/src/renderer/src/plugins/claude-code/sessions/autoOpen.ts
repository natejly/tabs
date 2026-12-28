import type { CodeSession } from '@tabs/protocol'

/** A session this fresh counts as "just started"; older ones (a reload, a long history) never pull a tab. */
export const FRESH_MS = 20_000

export const isFresh = (s: Pick<CodeSession, 'startedAt' | 'createdAt'>, now: number): boolean => now - (s.startedAt ?? s.createdAt) <= FRESH_MS

/** It had not started at the last look: all it has done is news. */
const startedSince = (s: Pick<CodeSession, 'startedAt'>, since: number): boolean => !!s.startedAt && s.startedAt > since

/**
 * Sessions to open now: the open Bot's own, Bot-started, live, just started, not opened by this window before. Marks them opened (once per session).
 * `since`: the last look. One that started after it opens however long ago that was, finished or not: nobody looks while the window is hidden.
 */
export function pickAutoOpen(list: readonly CodeSession[], agentId: string | null, opened: Set<string>, now: number, since = now): CodeSession[] {
  if (!agentId) return []
  const out = list.filter((s) => s.agentId === agentId && s.origin !== 'user' && !opened.has(s.id) && ((s.live && isFresh(s, now)) || startedSince(s, since)))
  for (const s of out) opened.add(s.id)
  return out
}

/**
 * What an answered look (asked at `at`) opens, for every Bot that was open since the last one (`due`: Bot -> when it was last looked at). After it only the open Bot is due.
 * A look that fails or is dropped must not get here, so `due` still holds its Bot: a notification for another Bot shows the window and changes the Bot in one go.
 */
export function pickDue(list: readonly CodeSession[], due: Map<string, number>, agentId: string, opened: Set<string>, now: number, at: number): { s: CodeSession; isNew: boolean }[] {
  const out = [...due].flatMap(([bot, since]) => pickAutoOpen(list, bot, opened, now, since).map((s) => ({ s, isNew: startedSince(s, since) })))
  due.clear()
  due.set(agentId, at)
  return out
}

/** What a session looked like at the last look: a panel opens only for something newer than this (a closed panel stays closed until then). */
export interface Seen { turns: number; diff: string; pr: string }
export type Proactive = { id: string; panel: 'diff' | 'pr' }

/**
 * "Open panels proactively": panels to open now. A session with a tab open that finished a turn with edits gets Diff; a new pull request gets PR.
 * First sight only records, except for a session in `fresh` (it started since the last look, so it is compared with nothing done). A panel the owner picked meanwhile (`owner(id)`) is refused, and that change still counts as seen, so it is not retried.
 */
export function pickProactive(list: readonly CodeSession[], seen: Map<string, Seen>, hasTab: (id: string) => boolean, owner: (id: string) => boolean, fresh?: ReadonlySet<string>): Proactive[] {
  const out: Proactive[] = []
  for (const s of list) {
    const now: Seen = { turns: s.turns, diff: s.files.join('\n'), pr: s.result?.pr?.url ?? '' }
    const was = seen.get(s.id) ?? (fresh?.has(s.id) ? { turns: 0, diff: '', pr: '' } : undefined)
    seen.set(s.id, now)
    if (!was || !hasTab(s.id) || s.vcs === 'none' || owner(s.id)) continue
    if (now.turns > was.turns && now.diff && now.diff !== was.diff) out.push({ id: s.id, panel: 'diff' })
    if (now.pr && now.pr !== was.pr) out.push({ id: s.id, panel: 'pr' })
  }
  return out
}
