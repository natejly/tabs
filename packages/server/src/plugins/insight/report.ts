/** Weekly friction report: arithmetic over compact rows, no content and no model. Pure, so every number is testable. */
import { finishedRun, type ApprovalRow, type MarkRow, type RunRow, type TurnRow, type Outcome } from './rows.js'

export interface ReportInput {
  /** End of the period (exclusive); the period is the `days` before it, compared with the `days` before that. */
  to: number; days: number
  turns: TurnRow[]; runs: RunRow[]; marks: MarkRow[]; asks: ApprovalRow[]
  jobs: { id: string; name: string }[]
  botName(id: string): string
}

const pct = (n: number, d: number): number | null => (d ? Math.round((n / d) * 1000) / 10 : null)
/** Nearest-rank percentile of an ascending list. */
const rank = (xs: number[], p: number): number | null => (xs.length ? xs[Math.min(xs.length - 1, Math.ceil(p * xs.length) - 1)]! : null)
const median = (xs: number[]): number | null => (xs.length ? (xs.length % 2 ? xs[(xs.length - 1) / 2]! : (xs[xs.length / 2 - 1]! + xs[xs.length / 2]!) / 2) : null)

function stats(i: ReportInput, from: number, to: number) {
  const turns = i.turns.filter((t) => t.endedAt >= from && t.endedAt < to)
  const markedIds = new Set(i.marks.map((m) => m.turnId))
  const by = (o: Outcome) => turns.filter((t) => t.outcome === o).length
  const userTurns = turns.filter((t) => t.source === 'user')
  const dur = turns.map((t) => Math.max(0, t.endedAt - t.startedAt)).sort((a, b) => a - b)
  const runs = i.runs.filter((r) => r.endedAt !== undefined && r.startedAt >= from && r.startedAt < to)
  const asks = i.asks.filter((a) => a.at >= from && a.at < to)
  const n = (s: string[]) => asks.filter((a) => s.includes(a.status)).length
  const routine = turns.filter((t) => t.source === 'routine')
  return {
    turns, userTurns, markedIds, runs,
    counts: { done: by('done'), unverified: by('unverified'), partial: by('partial'), blocked: by('blocked') },
    reprompt: pct(userTurns.filter((t) => t.reprompted).length, userTurns.length),
    jobsFinished: pct(runs.filter(finishedRun).length, runs.length),
    median: median(dur), p90: rank(dur, 0.9),
    asks: { approved: n(['approved']), denied: n(['denied']), expired: n(['expired']), asked: n(['approved', 'denied', 'expired', 'pending']) },
    marked: turns.filter((t) => markedIds.has(t.turnId)).length,
    routine: { ran: routine.length, notFinished: routine.filter((t) => t.outcome === 'partial' || t.outcome === 'blocked').length },
  }
}

const dur = (ms: number | null): string => (ms === null ? 'n/a' : ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 6000) / 10} min`)
const rate = (v: number | null): string => (v === null ? 'n/a' : `${v}%`)
const when = (ms: number): string => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const day = (ms: number): string => new Date(ms).toLocaleDateString('en-CA') // YYYY-MM-DD, local

interface Metric { label: string; cur: number | null; prev: number | null; fmt(v: number | null): string; unit: string }
const change = (m: Metric): string => {
  if (m.cur === null || m.prev === null) return 'no change to compare'
  const d = Math.round((m.cur - m.prev) * 10) / 10
  if (d === 0) return 'no change'
  return `${d > 0 ? '+' : '-'}${m.unit === 'ms' ? dur(Math.abs(d)) : `${Math.abs(d)}${m.unit}`}`
}

export function buildReport(i: ReportInput): string {
  const span = i.days * 86_400_000
  const from = i.to - span
  const cur = stats(i, from, i.to), prev = stats(i, from - span, from)
  const metrics: Metric[] = [
    { label: 'Working turns', cur: cur.turns.length, prev: prev.turns.length, fmt: String, unit: '' },
    { label: 'Done', cur: cur.counts.done, prev: prev.counts.done, fmt: String, unit: '' },
    { label: 'Not verified', cur: cur.counts.unverified, prev: prev.counts.unverified, fmt: String, unit: '' },
    { label: 'Partly done', cur: cur.counts.partial, prev: prev.counts.partial, fmt: String, unit: '' },
    { label: 'Blocked', cur: cur.counts.blocked, prev: prev.counts.blocked, fmt: String, unit: '' },
    { label: 'Marked wrong', cur: cur.marked, prev: prev.marked, fmt: String, unit: '' },
    { label: 'Re-prompt rate', cur: cur.reprompt, prev: prev.reprompt, fmt: rate, unit: ' pts' },
    { label: 'Saved jobs finished', cur: cur.jobsFinished, prev: prev.jobsFinished, fmt: rate, unit: ' pts' },
    { label: 'Approvals expired unseen', cur: cur.asks.expired, prev: prev.asks.expired, fmt: String, unit: '' },
    { label: 'Median time to result', cur: cur.median, prev: prev.median, fmt: dur, unit: 'ms' },
    { label: 'Slowest 10% (p90) time to result', cur: cur.p90, prev: prev.p90, fmt: dur, unit: 'ms' },
  ]
  const out: string[] = [`# Friction report: ${day(from)} to ${day(i.to - 1)}`, '']
  if (!cur.turns.length && !cur.runs.length && !cur.asks.asked) out.push('Nothing to report: no working turns, saved-job runs or approvals in this period.', '')
  out.push('## Numbers', '')
  out.push(`- Working turns: ${cur.turns.length} (done ${cur.counts.done}, not verified ${cur.counts.unverified}, partly done ${cur.counts.partial}, blocked ${cur.counts.blocked})`)
  out.push(`- Marked wrong: ${cur.marked}`)
  out.push(`- Re-prompt rate: ${rate(cur.reprompt)} of ${cur.userTurns.length} owner turns were followed by a nudge within 10 minutes`)
  out.push(`- Saved jobs finished: ${rate(cur.jobsFinished)} of ${cur.runs.length} runs`)
  out.push(`- Approvals: ${cur.asks.asked} asked, ${cur.asks.approved} approved, ${cur.asks.denied} denied, ${cur.asks.expired} expired unseen`)
  out.push(`- Time to result: median ${dur(cur.median)}, p90 ${dur(cur.p90)}`)
  out.push(`- Routine runs: ${cur.routine.ran}, ${cur.routine.notFinished} not finished (skipped runs are not recorded)`, '')

  out.push('## Compared with last week', '')
  for (const m of metrics) out.push(`- ${m.label}: ${m.fmt(m.cur)} now, ${m.fmt(m.prev)} last week (${change(m)})`)
  out.push('')

  out.push('## Saved jobs', '')
  const perJob = i.jobs.map((j) => ({ j, runs: cur.runs.filter((r) => r.jobId === j.id) })).filter((x) => x.runs.length)
  if (!perJob.length) out.push('No saved job ran in this period.')
  for (const { j, runs } of perJob) out.push(`- ${j.name}: ${runs.filter(finishedRun).length} of ${runs.length} finished`)
  out.push('')

  out.push('## Tools with the highest error rate', '')
  const tools = new Map<string, { calls: number; errors: number; reasons: Map<string, number> }>()
  for (const t of cur.turns) for (const [name, status, reason] of t.tools) {
    const s = tools.get(name) ?? { calls: 0, errors: 0, reasons: new Map() }
    s.calls++
    if (status === 'error') { s.errors++; if (reason) s.reasons.set(reason, (s.reasons.get(reason) ?? 0) + 1) }
    tools.set(name, s)
  }
  const bad = [...tools].filter(([, s]) => s.calls >= 5 && s.errors > 0).sort((a, b) => b[1].errors / b[1].calls - a[1].errors / a[1].calls || b[1].calls - a[1].calls).slice(0, 10)
  if (!bad.length) out.push('No tool with at least 5 calls had errors.')
  for (const [name, s] of bad) {
    out.push(`- ${name}: ${s.errors} of ${s.calls} calls failed (${rate(pct(s.errors, s.calls))})`)
    for (const [reason, n] of [...s.reasons].sort((a, b) => b[1] - a[1]).slice(0, 3)) out.push(`  - ${n}x ${reason}`)
  }
  out.push('')

  out.push('## Worst 5 turns', '')
  const score = (t: TurnRow) => ({ blocked: 4, partial: 3, unverified: 1, done: 0 })[t.outcome] + (cur.markedIds.has(t.turnId) ? 4 : 0) + (t.reprompted ? 2 : 0)
  const worst = cur.turns.map((t) => ({ t, s: score(t) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || (b.t.endedAt - b.t.startedAt) - (a.t.endedAt - a.t.startedAt)).slice(0, 5)
  if (!worst.length) out.push('No turn went badly.')
  for (const { t } of worst) {
    const why = [t.outcome, ...(cur.markedIds.has(t.turnId) ? ['marked wrong'] : []), ...(t.reprompted ? ['nudged'] : [])].join(', ')
    out.push(`- [${i.botName(t.botId)}, ${when(t.startedAt)}](chat/${t.botId}?entry=${t.turnId}): ${why}`)
  }
  out.push('')
  return out.join('\n')
}

/** The Monday 08:00 (local) at or before `now`. */
export function lastMonday8(now: Date): Date {
  const d = new Date(now)
  d.setHours(8, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  if (d > now) d.setDate(d.getDate() - 7)
  return d
}
