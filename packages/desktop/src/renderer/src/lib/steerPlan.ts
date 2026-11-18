import type { Entry, PlanItem } from '@boathouse/protocol'
import { CALLS, runWord } from './bean'

export type StepStatus = 'done' | 'running' | 'needs' | 'next' | 'skipped' | 'failed' | 'stopped'
export type PendingApproval = { /** The approval card's chat entry (the card scrolls to it). */ entryId: string; approvalId: string }
/** What the owner may do to a step, by its state. */
export interface StepCan { edit: boolean; skip: boolean; retry: boolean; remove: boolean; up: boolean; down: boolean }
export interface StepRow {
  n: number
  id: string
  text: string
  status: StepStatus
  /** Not started: the owner may edit or skip it. */
  open: boolean
  /** Skipped by the owner (Restore applies). A step the Bot dropped is just skipped. */
  byOwner: boolean
  edited: boolean
  can: StepCan
  sub?: string
  approval?: PendingApproval
}

/** The chat's newest plan card. */
export type Replan = NonNullable<Extract<Entry['body'], { kind: 'plan' }>['replan']>
export function latestPlan(entries: Entry[]): { entryId: string; todos: PlanItem[]; stopped?: boolean; pause?: 'next' | 'held'; replan?: Replan } | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!
    if (e.body.kind === 'plan') return { entryId: e.entryId, todos: e.body.todos, ...(e.body.stopped ? { stopped: true } : {}), ...(e.body.pause ? { pause: e.body.pause } : {}), ...(e.body.replan ? { replan: e.body.replan } : {}) }
  }
  return undefined
}

export function pendingApproval(entries: Entry[]): PendingApproval | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const b = entries[i]!.body
    if (b.kind === 'approval' && b.status === 'pending') return { entryId: entries[i]!.entryId, approvalId: b.approvalId }
  }
  return undefined
}

const waitingOn = (t: PlanItem, todos: PlanItem[]): string | undefined => {
  const by = new Map(todos.map((x, i) => [x.id ?? String(i + 1), x]))
  const w = (t.dependsOn ?? []).map((d) => by.get(d)).filter((d) => d && d.status !== 'completed' && d.status !== 'cancelled')
  return w.length ? `after ${w.map((d) => d!.content).join(', ')}` : undefined
}

/** A step that has not started (pending), or was skipped, can be taken out or moved; one that failed can be retried; neither a running nor a finished step can be touched. */
export function canDo(t: PlanItem, prev?: PlanItem, next?: PlanItem): StepCan {
  const free = (x?: PlanItem) => !!x && (x.status === 'pending' || x.status === 'cancelled')
  return {
    edit: t.status === 'pending' || t.status === 'failed',
    skip: t.status === 'pending' || t.status === 'failed',
    retry: t.status === 'failed',
    remove: free(t),
    up: free(t) && free(prev),
    down: free(t) && free(next),
  }
}

/** One row per step, in the Bot's order. Only the first running step carries the owner's pending approval. */
/** Why the server parks a step it took off in_progress when the owner pressed Stop. */
const STOPPED = 'Stopped before it finished'
export function stepRows(todos: PlanItem[], approval?: PendingApproval, paused = false, idle = false): StepRow[] {
  let needs = !approval
  return todos.map((t, i) => {
    const id = t.id ?? String(i + 1)
    const base = { n: i + 1, id, text: t.content, open: t.status === 'pending', byOwner: !!t.skipped, edited: !!t.edited, can: canDo(t, todos[i - 1], todos[i + 1]) }
    if (t.status === 'completed') return { ...base, status: 'done', ...(t.result ? { sub: t.result } : {}) }
    if (t.status === 'cancelled') return { ...base, status: 'skipped', sub: t.skipped ? 'Skipped by you' : 'Not needed' }
    if (t.status === 'failed') return { ...base, status: 'failed', ...(t.reason || t.result ? { sub: t.reason ?? t.result } : {}) }
    if (t.status === 'pending' && t.reason === STOPPED) return { ...base, status: 'stopped', sub: 'Not finished' } // Stop took it off the spinner (server steerplan onInterrupt)
    if (t.status === 'in_progress') {
      if (idle) return { ...base, status: 'stopped', sub: 'Not finished' } // the run ended with it still marked running: never leave it spinning
      if (!needs) { needs = true; return { ...base, status: 'needs', approval, sub: 'Waiting for your approval' } }
      return { ...base, status: 'running', ...(paused ? { sub: 'Paused after this step' } : t.result ? { sub: t.result } : {}) }
    }
    const w = waitingOn(t, todos)
    return { ...base, status: 'next', ...(w ? { sub: w } : {}) }
  })
}

export interface PlanDiff {
  added: PlanItem[]
  /** Steps the proposal dropped. A finished step is never one of them: it stays. */
  removed: PlanItem[]
  changed: { before: PlanItem; after: PlanItem }[]
  kept: number
}

/** What a proposed plan changes against the plan it would replace, by step id. */
export function planDiff(base: PlanItem[], proposed: PlanItem[]): PlanDiff {
  const id = (t: PlanItem, i: number) => t.id ?? String(i + 1)
  const was = new Map(base.map((t, i) => [id(t, i), t]))
  const now = new Map(proposed.map((t, i) => [id(t, i), t]))
  const added = proposed.filter((t, i) => !was.has(id(t, i)))
  const removed = base.filter((t, i) => !now.has(id(t, i)) && t.status !== 'completed')
  const changed = proposed.flatMap((t, i) => { const b = was.get(id(t, i)); return b && b.content !== t.content ? [{ before: b, after: t }] : [] })
  return { added, removed, changed, kept: proposed.length - added.length - changed.length }
}

export type PlanHead = { label: string; tone: 'work' | 'needs' | 'paused' | 'idle'; pausing: boolean }

/** The card's status chip and the Pause button's meaning. */
export function planHead(rows: StepRow[], pause: 'next' | 'held' | undefined, agentStatus = 'working', busy = true): PlanHead {
  if (pause === 'held') return { label: 'Paused', tone: 'paused', pausing: false }
  if (pause === 'next') return { label: 'Pausing after this step', tone: 'work', pausing: true }
  if (!busy) return { label: CALLS.idle, tone: 'idle', pausing: false }
  if (rows.some((r) => r.status === 'needs')) return { label: runWord(true, agentStatus), tone: 'needs', pausing: false }
  const cur = rows.find((r) => r.status === 'running')
  const word = runWord(false, agentStatus)
  return { label: cur ? `${word} · step ${cur.n}` : word, tone: 'work', pausing: false }
}

export const progress = (rows: StepRow[]): { done: number; total: number } => {
  const live = rows.filter((r) => r.status !== 'skipped')
  return { done: live.filter((r) => r.status === 'done').length, total: live.length }
}

/** The card shows while the plan has a step to go or one that failed (so it can be retried, running or not), and while a new plan waits for an answer. */
export const showCard = (rows: StepRow[], replan?: Replan): boolean =>
  rows.length > 0 && (!!replan || rows.some((r) => r.status === 'running' || r.status === 'needs' || r.status === 'next' || r.status === 'failed' || r.status === 'stopped'))

/** True while the dock above the composer is showing this chat's plan (the same test SteerDock uses for "live"). */
export function dockShowsPlan(entries: Entry[], busy: boolean): boolean {
  const plan = latestPlan(entries)
  return !!plan && showCard(stepRows(plan.todos, pendingApproval(entries), plan.pause === 'held', !busy))
}

/** Entries the dock already says: every plan card and the "New task"/"Added n tasks" line that only announces it. With no dock showing (a finished plan, a crew or read-only view) the one-line record stays so the plan is not invisible. */
export const announcedByDock = (e: Entry, dock: boolean): boolean =>
  dock && (e.body.kind === 'plan' || (e.body.kind === 'event_line' && e.body.open?.kind === 'todo' && /^(Added \d+ tasks|New task )/.test(e.body.text)))
