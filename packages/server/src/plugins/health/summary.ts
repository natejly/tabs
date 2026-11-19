import type { CodeMergeJob, Task } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errorStats, eventCount, recentErrors, startedAt, type ErrorRecord } from '../../errors.js'
import { redact } from '../../redact.js'
import { accounts } from '../google/client.js'
import { merges } from '../claude-code/store.js'

/** A background job running this long is probably wedged; a merge normally takes minutes. */
export const STUCK_TASK_MS = 6 * 3_600_000
export const STUCK_MERGE_MS = 3_600_000

export interface StuckJob { kind: 'task' | 'merge'; id: string; title: string; since: number }

/** Pure: which running tasks / merge jobs have been running past their threshold. */
export function findStuck(now: number, tasks: Task[], jobs: CodeMergeJob[]): StuckJob[] {
  return [
    ...tasks.filter((t) => t.status === 'running' && now - t.startedAt > STUCK_TASK_MS).map((t) => ({ kind: 'task' as const, id: t.id, title: redact(t.title).slice(0, 120), since: t.startedAt })),
    ...jobs.filter((j) => j.state === 'running' && now - (j.startedAt ?? j.createdAt) > STUCK_MERGE_MS).map((j) => ({ kind: 'merge' as const, id: j.id, title: redact(`${j.mode} ${j.branch}`).slice(0, 120), since: j.startedAt ?? j.createdAt })),
  ]
}

export interface HealthSummary {
  now: number
  startedAt: number
  uptimeMs: number
  windowHours: 24
  /** Newest first, redacted, no stacks. */
  recent: Omit<ErrorRecord, 'stack'>[]
  bySurface: Record<string, number>
  byLevel: Record<string, number>
  crashes: number
  failedWakes: number
  failedSends: number
  failedPushes: number
  stuckJobs: StuckJob[]
  /** Since the server started. */
  reconnects: number
  /** Google accounts that need signing in again (Apps → Google Workspace). */
  googleInvalid: string[]
}

export function healthSummary(ctx: Ctx, now = Date.now()): HealthSummary {
  const s = errorStats(now)
  return {
    now, startedAt, uptimeMs: now - startedAt, windowHours: 24,
    recent: recentErrors().slice(0, 50).map(({ stack: _s, ...r }) => ({ ...r, msg: redact(r.msg) })),
    bySurface: s.bySurface, byLevel: s.byLevel, crashes: s.crashes,
    failedWakes: s.bySurface.wake ?? 0, failedSends: s.bySurface.send ?? 0, failedPushes: s.bySurface.push ?? 0,
    stuckJobs: findStuck(now, ctx.tasks.list(), merges(ctx).list()),
    reconnects: eventCount('reconnect'),
    googleInvalid: accounts(ctx).list().filter((a) => a.invalid).map((a) => a.email),
  }
}
