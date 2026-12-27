import { formatRelative } from '../../lib/format'

/** One entry of GET /api/routines/:id/runs (newest first). */
export interface RoutineRun { id: string; startedAt: number; endedAt?: number; status: 'running' | 'ok' | 'queued' | 'failed' | 'skipped'; summary?: string; entryId?: string }

const WORD = { running: 'Running', ok: 'Done', queued: 'Queued', failed: 'Failed', skipped: 'Skipped' } as const
export const runWord = (r: RoutineRun): string => WORD[r.status]

/** "Failed · 3m ago · Quota hit" */
export function runLine(r: RoutineRun, now: number): string {
  return [runWord(r), formatRelative(r.startedAt, now), r.summary].filter(Boolean).join(' · ')
}

/**
 * The run a "Run now" click at `since` started, or undefined while the server has not logged one yet. 5 s of slack for clock rounding.
 * The log is newest first and a webhook or the schedule can start another run meanwhile, so it is the oldest one that counts, leaving out `known`: the runs logged before the click, over or still going.
 */
export const runSince = (runs: RoutineRun[], since: number, known: ReadonlySet<string> = new Set()): RoutineRun | undefined =>
  runs.findLast((r) => r.startedAt >= since - 5000 && !known.has(r.id))

/** The toast when a run finishes: a run that made a chat entry offers Open. */
export function finishedToast(name: string, r: RoutineRun): { text: string } {
  const what = r.status === 'ok' ? 'ran' : r.status === 'queued' ? 'was queued' : r.status === 'skipped' ? 'was skipped' : 'failed'
  return { text: `${name} ${what}${r.summary ? `: ${r.summary}` : ''}` }
}
