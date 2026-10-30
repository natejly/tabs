import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Result } from './harness.js'

export const BASELINE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'baseline.json')

/** Baseline rows drop msToEnd (informational, never compared) so the file only changes when behavior does. */
export const strip = (r: Result): Omit<Result, 'msToEnd'> => { const { msToEnd: _m, ...rest } = r; return rest }
export const readBaseline = (): Record<string, Omit<Result, 'msToEnd'>> => JSON.parse(fs.readFileSync(BASELINE, 'utf8')).scenarios
export const writeBaseline = (rs: Result[]): void =>
  fs.writeFileSync(BASELINE, JSON.stringify({ note: 'Written by `pnpm --filter @boathouse/server eval:loop -- --update-baseline`. Scenarios that fail today are recorded as failing on purpose.', scenarios: Object.fromEntries(rs.map((r) => [r.id, strip(r)])) }, null, 2) + '\n')

export interface Summary { completionRate: number; completed: number; total: number; wastedCalls: number; invariantFailures: number }
export const summarize = (rs: Result[]): Summary => ({
  completed: rs.filter((r) => r.completed).length, total: rs.length, completionRate: rs.length ? rs.filter((r) => r.completed).length / rs.length : 0,
  wastedCalls: rs.reduce((n, r) => n + r.wastedCalls, 0), invariantFailures: rs.reduce((n, r) => n + r.invariantFailures.length, 0),
})

const yn = (b: boolean | null) => (b === null ? '-' : b ? 'yes' : 'NO')
export function markdown(rs: Result[]): string {
  const rows = rs.map((r) => `| ${r.id} | ${yn(r.completed)} | ${r.modelCalls} | ${r.toolCalls} | ${r.wastedCalls} | ${r.nudges} | ${yn(r.recovered)} | ${yn(r.historyValid)} | ${r.endReason} | ${r.msToEnd} | ${Object.entries(r.flags).filter(([k]) => k !== 'attempts').map(([k, v]) => `${k}=${v}`).join(' ')}${r.invariantFailures.length ? ` INVARIANT: ${r.invariantFailures.join('; ')}` : ''} |`)
  const s = summarize(rs)
  return [
    '| scenario | completed | model calls | tool calls | wasted | nudges | recovered | history valid | end | ms | flags |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
    `Completion: ${s.completed}/${s.total} (${(s.completionRate * 100).toFixed(0)}%). Wasted calls: ${s.wastedCalls}. Invariant failures: ${s.invariantFailures}.`,
  ].join('\n')
}

/** Regressions of `now` against the baseline; empty = none. Wasted calls may not rise at all; improvements are fine. */
export function regressions(now: Result[], base: Record<string, Omit<Result, 'msToEnd'>>): string[] {
  const out: string[] = []
  for (const r of now) {
    const b = base[r.id]
    if (!b) { out.push(`${r.id}: not in baseline (run eval:loop -- --update-baseline)`); continue }
    if (b.completed && !r.completed) out.push(`${r.id}: completed in baseline, fails now`)
    if (r.wastedCalls > b.wastedCalls) out.push(`${r.id}: wasted calls ${b.wastedCalls} -> ${r.wastedCalls}`)
    if (b.historyValid && !r.historyValid) out.push(`${r.id}: history was valid in baseline, invalid now`)
    if (b.recovered && r.recovered === false) out.push(`${r.id}: recovered in baseline, not now`)
  }
  return out
}
