import type { Ctx } from '../../ctx.js'
import { adopt, listFor } from './import.js'
import { env as clock } from './store.js'

/** T3's limits: conversations active in the last 30 days, up to 100 per project per pass, up to 200 messages of each. A later pass picks up where this one stopped. */
export const IMPORT_PER_PROJECT = 100
export const IMPORT_MESSAGES = 200
export const IMPORT_DAYS = 30

export interface ImportTally {
  imported: number
  /** Over the per-pass cap: still to bring. */
  waiting: number
  already: number
  /** Not touched for 30 days. */
  older: number
  /** Written to in the last two minutes, so a CLI may still be at it. */
  running: number
  empty: number
  unreadable: number
  /** Its agent is not set up here. */
  unavailable: number
}
export const emptyTally = (): ImportTally => ({ imported: 0, waiting: 0, already: 0, older: 0, running: 0, empty: 0, unreadable: 0, unavailable: 0 })

/**
 * Adopt an approved repo's recent Claude Code and Codex conversations as stopped, owner-only, tainted records (import.ts adopt: nothing runs, the history
 * is data).
 */
export async function importRecent(ctx: Ctx, repo: string, agentId: string, cap = IMPORT_PER_PROJECT): Promise<ImportTally> {
  const l = await listFor(ctx, repo, Number.MAX_SAFE_INTEGER)
  const t = emptyTally()
  const since = clock.now() - IMPORT_DAYS * 86_400_000
  for (const s of [...l.sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (s.adopted) t.already++
    else if (s.updatedAt < since) t.older++
    else if (s.recent) t.running++
    else if (!s.messages) t.empty++
    else if (!l.engines[s.engine]) t.unavailable++
    else if (t.imported >= cap) t.waiting++
    else try { const r = await adopt(ctx, { engine: s.engine, id: s.id, repo: l.repo.id, agentId, keep: IMPORT_MESSAGES }); if (r.already) t.already++; else t.imported++ } catch { t.unreadable++ }
  }
  return t
}
