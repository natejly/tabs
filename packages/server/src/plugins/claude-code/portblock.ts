import type { Ctx } from '../../ctx.js'
import { liveRec } from './runner.js'
import { sessions, type Rec } from './store.js'

/**
 * Each worktree gets ten ports of its own, so two of them can run their dev servers at once: agents and actions see `TABS_PORT` (the first) and `TABS_PORT_COUNT`.
 * The block is kept on the session record and shared by every session in the same folder; a discarded or removed worktree frees its block.
 */
export const PORT_FIRST = 42_000
export const PORT_LAST = 48_990
export const PORT_COUNT = 10

export function portBlock(ctx: Ctx, s: Rec): number | undefined {
  if (s.remote) return undefined
  const rec = liveRec(ctx, s.id) ?? sessions(ctx).get(s.id) ?? s
  if (rec.portBase) return rec.portBase
  const others = sessions(ctx).list().filter((o) => o.id !== rec.id && !o.discardedAt && !o.result?.worktreeGone)
  let base = others.find((o) => o.cwd === rec.cwd && o.portBase)?.portBase
  if (!base) {
    if (!rec.madeWt || rec.cwd !== rec.madeWt) return undefined // the project folder keeps its usual ports
    const used = new Set(others.map((o) => o.portBase))
    base = PORT_FIRST
    while (used.has(base) && base < PORT_LAST) base += PORT_COUNT
  }
  rec.portBase = base
  if (sessions(ctx).get(rec.id)) sessions(ctx).put(rec) // a start that has not stored its record yet keeps it on the object
  return base
}

export function portEnv(ctx: Ctx, s: Rec): Record<string, string> {
  const base = portBlock(ctx, s)
  return base ? { TABS_PORT: String(base), TABS_PORT_COUNT: String(PORT_COUNT) } : {}
}
