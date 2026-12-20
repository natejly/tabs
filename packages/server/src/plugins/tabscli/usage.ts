import type { DB } from '../../db.js'

export interface DayModel { day: string; model: string; calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }

const DAY = /^\d{4}-\d{2}-\d{2}$/
export const validDay = (s: unknown): s is string => typeof s === 'string' && DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))

/** Daily totals by model from the per-call ledger (90 days kept). The ledger stores `day` in the owner's timezone. */
export function dailyByModel(db: DB, since: string, until: string): { days: DayModel[]; unpriced: string[] } {
  const days = db.prepare(`SELECT day, model, COUNT(*) AS calls, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cacheRead, SUM(cache_write) AS cacheWrite, SUM(usd) AS usd
    FROM usage_calls WHERE day>=? AND day<=? GROUP BY day, model ORDER BY day, model`).all(since, until) as DayModel[]
  // A paid call with tokens and no cost is unpriced; local and plan calls are free by design.
  const unpriced = (db.prepare(`SELECT DISTINCT model FROM usage_calls WHERE day>=? AND day<=? AND usd=0 AND billing NOT IN ('subscription','local') AND input+output>0`).all(since, until) as { model: string }[]).map((r) => r.model)
  return { days, unpriced }
}
