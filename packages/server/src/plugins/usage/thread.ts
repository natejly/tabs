import type { DB } from '../../db.js'

export interface ThreadUsage {
  calls: number
  toolCalls: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Dollars over the priced (API key) calls only. */
  usd: number
  /** Calls with a price vs without (subscription and local models cost 0 and are not priced). */
  priced: number
  unpriced: number
  /** The model that made most calls, then the rest by calls. */
  models: { model: string; calls: number }[]
}

/** What one thread (a session, and its side turns `<sid>~..`) has cost so far, from the usage ledger. */
export function threadUsage(db: DB, sid: string): ThreadUsage {
  const like = `${sid.replace(/[\\%_]/g, '\\$&')}~%`
  const rows = db.prepare("SELECT model, billing, COUNT(*) AS n, SUM(input) AS i, SUM(output) AS o, SUM(cache_read) AS cr, SUM(cache_write) AS cw, SUM(usd) AS usd FROM usage_calls WHERE session_id=? OR session_id LIKE ? ESCAPE '\\' GROUP BY model, billing").all(sid, like) as { model: string; billing: string; n: number; i: number; o: number; cr: number; cw: number; usd: number }[]
  const out: ThreadUsage = { calls: 0, toolCalls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0, priced: 0, unpriced: 0, models: [] }
  const byModel = new Map<string, number>()
  for (const r of rows) {
    out.calls += r.n; out.input += r.i; out.output += r.o; out.cacheRead += r.cr; out.cacheWrite += r.cw
    if (r.billing === 'api_key') { out.usd += r.usd; out.priced += r.n } else out.unpriced += r.n
    byModel.set(r.model, (byModel.get(r.model) ?? 0) + r.n)
  }
  out.models = [...byModel].map(([model, calls]) => ({ model, calls })).sort((a, b) => b.calls - a.calls)
  out.toolCalls = (db.prepare("SELECT COUNT(*) AS n FROM entries WHERE kind='tool_call' AND session_id=?").get(sid) as { n: number }).n
  return out
}
