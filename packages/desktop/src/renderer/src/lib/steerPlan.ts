import type { Entry, PlanItem } from '@boathouse/protocol'
import { runWord } from './bean'

export type StepStatus = 'done' | 'running' | 'needs' | 'next' | 'skipped' | 'failed'
export type PendingApproval = { /** The approval card's chat entry (the card scrolls to it). */ entryId: string; approvalId: string }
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
  sub?: string
  approval?: PendingApproval
}

/** The chat's newest plan card. */
export function latestPlan(entries: Entry[]): { entryId: string; todos: PlanItem[]; pause?: 'next' | 'held' } | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!
    if (e.body.kind === 'plan') return { entryId: e.entryId, todos: e.body.todos, ...(e.body.pause ? { pause: e.body.pause } : {}) }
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

/** One row per step, in the Bot's order. Only the first running step carries the owner's pending approval. */
export function stepRows(todos: PlanItem[], approval?: PendingApproval, paused = false): StepRow[] {
  let needs = !approval
  return todos.map((t, i) => {
    const id = t.id ?? String(i + 1)
    const base = { n: i + 1, id, text: t.content, open: t.status === 'pending', byOwner: !!t.skipped, edited: !!t.edited }
    if (t.status === 'completed') return { ...base, status: 'done', ...(t.result ? { sub: t.result } : {}) }
    if (t.status === 'cancelled') return { ...base, status: 'skipped', sub: t.skipped ? 'Skipped by you' : 'Not needed' }
    if (t.status === 'failed') return { ...base, status: 'failed', ...(t.reason || t.result ? { sub: t.reason ?? t.result } : {}) }
    if (t.status === 'in_progress') {
      if (!needs) { needs = true; return { ...base, status: 'needs', approval, sub: 'Waiting for your approval' } }
      return { ...base, status: 'running', ...(paused ? { sub: 'Paused after this step' } : t.result ? { sub: t.result } : {}) }
    }
    const w = waitingOn(t, todos)
    return { ...base, status: 'next', ...(w ? { sub: w } : {}) }
  })
}

export type PlanHead = { label: string; tone: 'work' | 'needs' | 'paused'; pausing: boolean }

/** The card's status chip and the Pause button's meaning. */
export function planHead(rows: StepRow[], pause: 'next' | 'held' | undefined, agentStatus = 'working'): PlanHead {
  if (pause === 'held') return { label: 'Paused', tone: 'paused', pausing: false }
  if (pause === 'next') return { label: 'Pausing after this step', tone: 'work', pausing: true }
  if (rows.some((r) => r.status === 'needs')) return { label: runWord(true, agentStatus), tone: 'needs', pausing: false }
  const cur = rows.find((r) => r.status === 'running')
  const word = runWord(false, agentStatus)
  return { label: cur ? `${word} · step ${cur.n}` : word, tone: 'work', pausing: false }
}

export const progress = (rows: StepRow[]): { done: number; total: number } => {
  const live = rows.filter((r) => r.status !== 'skipped')
  return { done: live.filter((r) => r.status === 'done').length, total: live.length }
}

/** The card shows while the thread runs or is paused, and while the plan still has a step to go. */
export const showCard = (rows: StepRow[], busy: boolean, pause: 'next' | 'held' | undefined): boolean =>
  rows.length > 0 && (busy || !!pause) && rows.some((r) => r.status === 'running' || r.status === 'needs' || r.status === 'next')
