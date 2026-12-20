import fs from 'node:fs'
import path from 'node:path'

export interface TraceSummary {
  events: number; since: number | null
  turns: { count: number; byReason: Record<string, number> }
  tools: { name: string; calls: number; errors: number; p50Ms: number; p95Ms: number; maxMs: number }[]
  errors: { error: string; count: number }[]
}

const pct = (xs: number[], p: number): number => (xs.length ? xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]! : 0)

/** Pure: latency and errors from loop-trace lines (JSON, one per line). Lines that do not parse are skipped. */
export function summarize(lines: readonly string[], o: { since?: number; limit?: number } = {}): TraceSummary {
  const ev: Record<string, unknown>[] = []
  for (const l of lines) { try { const j = JSON.parse(l) as Record<string, unknown>; if (typeof j.ts === 'number' && (!o.since || j.ts >= o.since)) ev.push(j) } catch { /* torn line */ } }
  const use = o.limit && o.limit > 0 ? ev.slice(-o.limit) : ev
  const tools = new Map<string, { ms: number[]; errors: number; n: number }>()
  const errs = new Map<string, number>()
  const byReason: Record<string, number> = {}
  let turns = 0
  for (const e of use) {
    if (e.type === 'turn_end') { turns++; const r = String(e.reason ?? 'unknown'); byReason[r] = (byReason[r] ?? 0) + 1 }
    if (e.type !== 'tool') continue
    const name = String(e.name ?? 'unknown')
    const t = tools.get(name) ?? { ms: [], errors: 0, n: 0 }
    t.n++
    if (typeof e.durationMs === 'number') t.ms.push(e.durationMs)
    if (e.status === 'error') { t.errors++; const m = String(e.error ?? 'error').slice(0, 120); errs.set(`${name}: ${m}`, (errs.get(`${name}: ${m}`) ?? 0) + 1) }
    tools.set(name, t)
  }
  return {
    events: use.length, since: use[0] ? (use[0].ts as number) : null,
    turns: { count: turns, byReason },
    tools: [...tools].map(([name, t]) => { const s = t.ms.slice().sort((a, b) => a - b); return { name, calls: t.n, errors: t.errors, p50Ms: pct(s, 50), p95Ms: pct(s, 95), maxMs: s[s.length - 1] ?? 0 } }).sort((a, b) => b.calls - a.calls),
    errors: [...errs].map(([error, count]) => ({ error, count })).sort((a, b) => b.count - a.count).slice(0, 20),
  }
}

/** The loop trace files, oldest first (Trace rotates loop.jsonl into .1 to .3). */
export function traceLines(dataRoot: string): string[] {
  const dir = path.join(dataRoot, 'logs')
  return ['loop.3.jsonl', 'loop.2.jsonl', 'loop.1.jsonl', 'loop.jsonl'].flatMap((f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean) } catch { return [] } })
}
