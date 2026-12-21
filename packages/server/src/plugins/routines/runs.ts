import type { Ctx } from '../../ctx.js'

/** One run of a routine. `entryId` links the chat entry it produced (a report or reminder), when it made one. */
export interface RunRec { id: string; startedAt: number; endedAt?: number; status: 'running' | 'ok' | 'queued' | 'failed' | 'skipped'; summary?: string; entryId?: string }
interface Doc { id: string; agentId: string; runs: RunRec[] }
export const RUNS_KEEP = 50

const coll = (ctx: Ctx) => ctx.store<Doc>('routineruns')

/** Newest first. */
export const listRuns = (ctx: Ctx, routineId: string): RunRec[] => [...(coll(ctx).get(routineId)?.runs ?? [])].reverse()

/** Add a run, or replace the one with the same id. Keeps the last 50. Never throws: a closing database must not fail a run. */
export function putRun(ctx: Ctx, routineId: string, agentId: string, run: RunRec): void {
  try {
    const doc = coll(ctx).get(routineId) ?? { id: routineId, agentId, runs: [] }
    const i = doc.runs.findIndex((r) => r.id === run.id)
    if (i >= 0) doc.runs[i] = run
    else doc.runs.push(run)
    coll(ctx).put({ ...doc, runs: doc.runs.slice(-RUNS_KEEP) })
  } catch { /* bookkeeping only */ }
}

/** Boot: a run still "running" belongs to a server that died; close it. */
export function closeStaleRuns(ctx: Ctx): void {
  for (const d of coll(ctx).list()) {
    if (!d.runs.some((r) => r.status === 'running')) continue
    const r = ctx.scheduler.get(d.id) // a plain cron routine is not in the recovery list: say in its chat that the run was cut off
    const sid = ctx.agents.get(d.agentId)?.currentSessionId
    if (r && sid && r.trigger.kind === 'cron' && !r.until) { try { ctx.tx.add(d.agentId, sid, { kind: 'notice', text: `The routine "${r.name}" was running when the app closed and did not finish. It may have partly run; check before running it again.` }) } catch { /* notice only */ } }
    coll(ctx).put({ ...d, runs: d.runs.map((r) => (r.status === 'running' ? { ...r, status: 'failed' as const, endedAt: r.startedAt, summary: 'Interrupted when the app closed' } : r)) })
  }
}
