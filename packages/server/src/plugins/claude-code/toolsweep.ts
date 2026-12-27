import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { dropTools } from './eventcap.js'
import { env as clock, sessions } from './store.js'

/** "Delete old tool calls" (off by default): once the database passes 1 GB, tool calls, output and thinking of sessions quiet for 30 days go. Messages, answers, plans, the checklist and failed steps stay. */
export const SWEEP = { days: 30, bytes: 1024 ** 3, everyMs: 6 * 3600_000, perRun: 50 }
const last = new CtxWeakMap<number>()
const swept = new CtxWeakMap<Set<string>>()

export function sweepTools(ctx: Ctx): number {
  if (ctx.settings.get().codeDeleteOldTools !== true) return 0
  const now = clock.now()
  if (now - (last.get(ctx) ?? 0) < SWEEP.everyMs) return 0
  last.set(ctx, now)
  if ((ctx.db.pragma('page_count', { simple: true }) as number) * (ctx.db.pragma('page_size', { simple: true }) as number) < SWEEP.bytes) return 0
  const done = swept.get(ctx) ?? new Set<string>()
  swept.set(ctx, done)
  let rows = 0, n = 0
  for (const s of sessions(ctx).list()) {
    if (n >= SWEEP.perRun) break
    if (s.live || s.state === 'running' || s.state === 'waiting' || s.state === 'queued' || now - Math.max(s.endedAt ?? 0, s.turnAt ?? 0, s.startedAt ?? 0, s.createdAt) < SWEEP.days * 86_400_000) { done.delete(s.id); continue }
    if (done.has(s.id)) continue
    done.add(s.id); n++
    rows += dropTools(ctx, s.id)
  }
  if (rows) ctx.audit.log('claude_code_old_tools_deleted', undefined, { rows, sessions: n })
  return rows
}
