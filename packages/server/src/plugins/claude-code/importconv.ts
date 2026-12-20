import type { Ctx } from '../../ctx.js'
import { adopt, listFor } from './import.js'

/** T3's Welcome import also brings in each project's recent conversations, newest first. This many per project; the rest stay in the CLI's own history, importable one by one. */
export const IMPORT_PER_PROJECT = 10

/**
 * Adopt the most recent Claude Code and Codex conversations of an approved repo as stopped, owner-only, tainted records (import.ts adopt: nothing runs, the history
 * is data). One running in a terminal right now is skipped (its copy would race the CLI), as is one already imported or one that cannot be read.
 */
export async function importRecent(ctx: Ctx, repo: string, agentId: string, cap = IMPORT_PER_PROJECT): Promise<{ imported: number; skipped: number }> {
  const l = await listFor(ctx, repo)
  const todo = l.sessions.filter((s) => !s.adopted && !s.recent && l.engines[s.engine]).sort((a, b) => b.updatedAt - a.updatedAt)
  let imported = 0, skipped = l.sessions.length - todo.length
  for (const s of todo) {
    if (imported >= cap) { skipped++; continue }
    try { const r = await adopt(ctx, { engine: s.engine, id: s.id, repo: l.repo.id, agentId }); if (r.already) skipped++; else imported++ } catch { skipped++ }
  }
  return { imported, skipped }
}
