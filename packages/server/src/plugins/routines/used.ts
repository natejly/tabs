import type { BillingSource } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { estimateUsd, isPriced, payerOf } from '../../usage.js'

/** What one payer was charged: tokens always; dollars only for a metered key (`usd` null: no price known). */
export interface UsedPart { payer: string; tokens: number; metered: boolean; usd: number | null }
export interface RoutineUsed { last: UsedPart[]; month: UsedPart[] }
interface Row { session_id: string; model: string; billing: BillingSource; at: number; input: number; output: number; cr: number; cw: number; usd: number }

function fold(rows: Row[]): UsedPart[] {
  const parts = new Map<string, UsedPart>()
  for (const r of rows) {
    const payer = payerOf(r.billing, r.model, 'routine')
    const metered = r.billing === 'api_key'
    const p = parts.get(payer) ?? { payer, tokens: 0, metered, usd: metered ? 0 : null }
    p.tokens += r.input + r.output + r.cr + r.cw
    if (metered && p.usd !== null) {
      if (r.usd > 0) p.usd += r.usd
      else if (isPriced(r.model)) p.usd += estimateUsd(r.model, { input: r.input, output: r.output, cacheRead: r.cr, cacheWrite: r.cw, serverTools: 0 })
      else p.usd = null
    }
    parts.set(payer, p)
  }
  return [...parts.values()]
}

/** The ledger's rows for a routine's own runs (session `rt:<routine>:<run>`), over the last 30 days. */
export function routineUsed(ctx: Ctx, routineId: string, now: number): RoutineUsed {
  const rows = ctx.db.prepare('SELECT session_id, model, billing, at, input, output, cache_read AS cr, cache_write AS cw, usd FROM usage_calls WHERE session_id>=? AND session_id<? AND at>=? ORDER BY at')
    .all(`rt:${routineId}:`, `rt:${routineId};`, now - 30 * 86_400_000) as Row[]
  const latest = rows.at(-1)?.session_id
  return { last: fold(rows.filter((r) => r.session_id === latest)), month: fold(rows) }
}
