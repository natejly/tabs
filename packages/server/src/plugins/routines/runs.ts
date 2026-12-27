import type { Ctx } from '../../ctx.js'
import { carded, endPromise, flag, MAY_HAVE_ACTED, onlyReads } from './failures.js'
import { type Held, holdOf, holds } from './hold.js'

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

/** Is the card that stands for this event up, and still right? The plan card promises a run: with none planned, it is not. */
const hasCard = (ctx: Ctx, routineId: string, e: Held): boolean => !!e.why && carded(ctx, routineId, e.why) && (e.why !== 'plan' || holdOf(ctx, routineId)?.resumeAt != null)

/** Boot: a run still "running" belongs to a server that died; close it. A run nothing else will pick up gets a card with a button. */
export function closeStaleRuns(ctx: Ctx): void {
  for (const d of coll(ctx).list()) {
    if (!d.runs.some((r) => r.status === 'running')) continue
    const r = ctx.scheduler.get(d.id)
    // A code or thread run leaves no tool cards here, so what it did is unknown.
    const acted = !!r && (!!r.code || !ctx.agents.get(d.agentId) || !onlyReads(ctx, r.id))
    if (r && !r.reminder && (r.trigger.kind === 'once' || (r.trigger.kind === 'cron' && !r.until) || holdOf(ctx, r.id)?.events.length)) {
      // Which event it was handling is not known: every one that no card stands for yet.
      const refs = holdOf(ctx, r.id)?.events.filter((e) => !hasCard(ctx, r.id, e)).map((e) => e.ref)
      flag(ctx, ctx.triggers.notifier, r, 'cut', 'the app closed while it ran', 'The run was cut off and did not finish.', { acted, refs })
    }
    if (r) endPromise(ctx, r.id) // it may have been the run of the plan's reset, with no event to put on a card
    coll(ctx).put({ ...d, runs: d.runs.map((x) => (x.status === 'running' ? { ...x, status: 'failed' as const, endedAt: x.startedAt, summary: `Interrupted when the app closed${acted ? `. ${MAY_HAVE_ACTED}` : ''}` } : x)) })
  }
  // Events still waiting behind a run when the app closed: nothing else would ever start them.
  for (const h of holds(ctx)) {
    const r = ctx.scheduler.get(h.id)
    if (!r) continue
    const old = h.events.every((e) => !e.why) && carded(ctx, r.id) // kept before cards knew their events: the card that is up is about them
    const refs = h.events.filter((e) => !ctx.triggers.willRun(r.id, e.ref) && !(e.why ? hasCard(ctx, r.id, e) : old)).map((e) => e.ref)
    if (refs.length) flag(ctx, ctx.triggers.notifier, r, 'cut', 'the app closed first', 'An event was still waiting.', { refs })
  }
}
