import type { Initiator, PlanItem, PlanStatus } from '@boathouse/protocol'
import { kvGet, kvSet, type DB } from './db.js'
import { isDestructive } from './destructive.js'
import type { ToolDef } from './tools/types.js'

/** One retry, then the step and everything that waits on it are failed. */
export const PLAN_RETRY_MS = 1500

export interface DagStep {
  id: string
  content: string
  status: PlanStatus
  dependsOn: string[]
  result?: string
}

export interface Checkpoint {
  sessionId: string
  source: Initiator
  /** Set only when the owner approved the plan card (Build). A model's own todo_write never waives a gate. */
  approvedBy?: 'owner'
  /** The owner pressed Stop on this run: the plan stays for a resume, but nothing nudges the Bot to finish it. */
  stopped?: true
  todos: DagStep[]
  /** Successful irreversible (outbound/destructive) calls already performed. A matching call returns the stored result; reversible calls always re-run. */
  effects: { key: string; result: string; /** The step that was running when it happened. */ step?: string }[]
}

const keyOf = (agentId: string) => `plan:${agentId}`
const canon = (v: unknown): string =>
  v && typeof v === 'object'
    ? Array.isArray(v)
      ? `[${v.map(canon).join(',')}]`
      : `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v) ?? 'null'

export const effectKey = (name: string, input: unknown): string => `${name}:${canon(input)}`

/** A list with no dependsOn is a chain (each step waits on the one before it). An explicit dependsOn is a DAG. */
export function stepsFrom(raw: PlanItem[]): DagStep[] {
  const explicit = raw.some((t) => Array.isArray(t.dependsOn))
  const ids = raw.map((t, i) => (typeof t.id === 'string' && t.id.trim() ? t.id.trim().slice(0, 40) : `s${i + 1}`))
  return raw.map((t, i) => {
    const dependsOn = Array.isArray(t.dependsOn)
      ? t.dependsOn.filter((d): d is string => typeof d === 'string' && !!d.trim()).map((d) => d.trim().slice(0, 40))
      : !explicit && i > 0 ? [ids[i - 1]!] : []
    const result = typeof t.result === 'string' && t.result.trim() ? t.result.trim().slice(0, 500) : undefined
    return { id: ids[i]!, content: t.content, status: t.status, dependsOn, ...(result ? { result } : {}) }
  })
}

const open = (s: DagStep) => s.status === 'pending' || s.status === 'in_progress'

/** First step that is not finished and whose dependencies are all completed. */
export function nextStep(todos: DagStep[]): DagStep | undefined {
  const done = new Set(todos.filter((t) => t.status === 'completed' || t.status === 'cancelled').map((t) => t.id))
  return todos.find((t) => open(t) && t.dependsOn.every((d) => done.has(d)))
}

/** Open steps of this session's plan, only while one of them can run now (a plan stuck on a failed dependency is the owner's to untangle). */
export function openSteps(cp: Checkpoint | undefined, sessionId: string): DagStep[] {
  return cp && !cp.stopped && cp.sessionId === sessionId && nextStep(cp.todos) ? cp.todos.filter(open) : []
}

/** Steps that wait on each other and nothing is ready. */
export function stuck(todos: DagStep[]): boolean {
  return todos.some(open) && !nextStep(todos)
}

/** Fail `id` and every step that depends on it, directly or further down the DAG. */
export function failDownstream(todos: DagStep[], id: string, reason: string): DagStep[] {
  const drop = new Set<string>()
  if (todos.some((t) => t.id === id)) drop.add(id)
  let grew = true
  while (grew) {
    grew = false
    for (const t of todos) {
      if (drop.has(t.id) || t.status === 'completed' || t.status === 'cancelled') continue
      if (t.dependsOn.some((d) => drop.has(d))) { drop.add(t.id); grew = true }
    }
  }
  return todos.map((t) => {
    if (!drop.has(t.id)) return t
    const result = t.id === id ? reason.slice(0, 500) : (t.result ?? 'Failed: an earlier step failed.')
    return { ...t, status: 'failed' as const, result }
  })
}

/** Send, permanent delete, or a destructive command: the tool says so (`irreversible`, else outbound or destructive). Everything else in an open plan runs without asking. */
export function irreversible(def: ToolDef | undefined, input: Record<string, unknown>, flags: { outbound?: boolean; destructive?: boolean }): boolean {
  const own = def?.irreversible?.(input)
  if (own !== undefined) return own
  if (flags.outbound || flags.destructive) return true
  const cmd = typeof input.command === 'string' ? input.command : ''
  return !!cmd && isDestructive(cmd)
}

export function resumeNote(cp: Checkpoint): string {
  const next = nextStep(cp.todos)
  const done = cp.todos.filter((t) => t.status === 'completed')
  const lines = done.map((t) => `- ${t.id} ${t.content}${t.result ? `: ${t.result}` : ''}`)
  return [
    '<resume>',
    'The previous run stopped. Continue this plan at the first unfinished step. Do not repeat a completed step or a side effect that already ran.',
    lines.length ? `Completed:\n${lines.join('\n')}` : 'Nothing is completed yet.',
    next ? `Next: ${next.id} ${next.content}${next.result ? `\nAlready produced for ${next.id}: ${next.result}` : ''}` : 'No unfinished step.',
    '</resume>',
  ].join('\n')
}

export function loadCheckpoint(db: DB, agentId: string): Checkpoint | undefined {
  const raw = kvGet(db, keyOf(agentId))
  if (!raw) return undefined
  try {
    const c = JSON.parse(raw) as Checkpoint
    if (!c || c.sessionId === undefined || !Array.isArray(c.todos)) return undefined
    return { sessionId: c.sessionId, source: c.source, ...(c.approvedBy === 'owner' ? { approvedBy: 'owner' as const } : {}), ...(c.stopped ? { stopped: true as const } : {}), todos: c.todos, effects: Array.isArray(c.effects) ? c.effects : [] }
  } catch {
    return undefined
  }
}

/** Drops the checkpoint once nothing is left to run, so a later identical call is free to run again. */
export function saveCheckpoint(db: DB, agentId: string, cp: Checkpoint): void {
  kvSet(db, keyOf(agentId), nextStep(cp.todos) ? JSON.stringify(cp) : '')
  if (cp.effects.some((e) => e.step)) {
    // The open plan is dropped when a run ends; what it already sent stays on a ledger so the owner is asked before a failed step repeats it.
    const old = loadLedger(db, agentId)
    const keep = old.sessionId === cp.sessionId ? old.effects.filter((e) => !cp.effects.some((n) => n.key === e.key)) : []
    kvSet(db, ledgerKey(agentId), JSON.stringify({ sessionId: cp.sessionId, effects: [...keep, ...cp.effects.filter((e) => e.step)].slice(-50) }))
  }
}

const ledgerKey = (agentId: string) => `planfx:${agentId}`
function loadLedger(db: DB, agentId: string): { sessionId: string; effects: Checkpoint['effects'] } {
  try {
    const l = JSON.parse(kvGet(db, ledgerKey(agentId)) || '{}') as { sessionId?: string; effects?: Checkpoint['effects'] }
    return { sessionId: l.sessionId ?? '', effects: Array.isArray(l.effects) ? l.effects : [] }
  } catch { return { sessionId: '', effects: [] } }
}

/** Irreversible calls already made while `stepId` ran, in the open plan or on the ledger of the last one. */
export function effectsOf(db: DB, agentId: string, sessionId: string, stepId: string): Checkpoint['effects'] {
  const cp = loadCheckpoint(db, agentId)
  const l = loadLedger(db, agentId)
  const all = [...(l.sessionId === sessionId ? l.effects : []), ...(cp && cp.sessionId === sessionId ? cp.effects : [])]
  return all.filter((e, i) => e.step === stepId && all.findIndex((x) => x.key === e.key) === i)
}

/** The owner said run it again: forget what `stepId` did, so a matching call is not answered from the record. */
export function forgetEffects(db: DB, agentId: string, sessionId: string, stepId: string): void {
  const l = loadLedger(db, agentId)
  if (l.sessionId === sessionId) kvSet(db, ledgerKey(agentId), JSON.stringify({ ...l, effects: l.effects.filter((e) => e.step !== stepId) }))
  const cp = loadCheckpoint(db, agentId)
  if (cp && cp.sessionId === sessionId) kvSet(db, keyOf(agentId), JSON.stringify({ ...cp, effects: cp.effects.filter((e) => e.step !== stepId) }))
}

/** What a checkpoint rebuilt from the card starts with: the ledger's effects. */
export const ledgerEffects = (db: DB, agentId: string, sessionId: string): Checkpoint['effects'] => { const l = loadLedger(db, agentId); return l.sessionId === sessionId ? l.effects : [] }

/** Owner Stop (or a resume, `stopped` false) on this chat's open plan. */
export function setStopped(db: DB, agentId: string, sessionId: string, stopped: boolean): void {
  const cp = loadCheckpoint(db, agentId)
  if (!cp || cp.sessionId !== sessionId || !!cp.stopped === stopped) return
  const { stopped: _, ...rest } = cp
  kvSet(db, keyOf(agentId), JSON.stringify(stopped ? { ...rest, stopped: true } : rest))
}

export function clearCheckpoint(db: DB, agentId: string): void {
  kvSet(db, keyOf(agentId), '')
}

/** Start fresh: what the last plan already sent must not follow the owner into a new topic. (A finished run keeps it: clearCheckpoint leaves the ledger.) */
export function clearLedger(db: DB, agentId: string): void {
  db.prepare('DELETE FROM settings WHERE key=?').run(ledgerKey(agentId))
}

export function toPlanItems(todos: DagStep[]): PlanItem[] {
  return todos.map((t) => ({ content: t.content, status: t.status, id: t.id, dependsOn: t.dependsOn, ...(t.result ? { result: t.result } : {}) }))
}

export function rememberEffect(cp: Checkpoint, key: string, result: string, stepId?: string, keep = true): Checkpoint {
  const short = result.slice(0, 500)
  const effects = keep ? [...cp.effects.filter((e) => e.key !== key), { key, result: result.slice(0, 2000), ...(stepId ? { step: stepId } : {}) }] : cp.effects
  const todos = cp.todos.map((t) => (t.id === stepId ? { ...t, result: short } : t))
  return { ...cp, effects, todos }
}

/** Does this chat have a plan with unfinished steps? A gate is waived only by an owner-approved one (`anyone` is for retry, which waives nothing); `planEntryId` is for the UI card. */
export function planOpen(db: DB, agentId: string, sessionId: string, anyone = false): boolean {
  const cp = loadCheckpoint(db, agentId)
  return !!cp && (anyone || cp.approvedBy === 'owner') && cp.sessionId === sessionId && !!nextStep(cp.todos)
}
