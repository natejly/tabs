import type { Ctx } from '../../ctx.js'

/** One run of a routine. `entryId` links the chat entry it produced (a report or reminder), when it made one. */
export interface RunRec { id: string; startedAt: number; endedAt?: number; status: 'running' | 'ok' | 'failed' | 'skipped'; summary?: string; entryId?: string }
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
    coll(ctx).put({ ...d, runs: d.runs.map((r) => (r.status === 'running' ? { ...r, status: 'failed' as const, endedAt: r.startedAt, summary: 'Interrupted when the app closed' } : r)) })
  }
}
