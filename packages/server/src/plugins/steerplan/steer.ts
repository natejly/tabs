import type { Entry, PlanItem } from '@boathouse/protocol'
import { loadCheckpoint, saveCheckpoint, type DagStep } from '../../checkpoint.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { HttpError } from '../../util.js'

/** What the owner changed in this chat's plan, and whether the Bot holds at the next step boundary. Per chat (session), in kv. */
export interface Steer {
  paused: boolean
  /** When the pause was asked for: a run that started later never saw it, so it is stale. */
  pausedAt?: number
  /** The plan card these choices belong to; a new plan (new card) drops them, so s2 of an old plan never skips s2 of the next. */
  card?: string
  skip: string[]
  edit: Record<string, string>
  /** Ids brought back since the model was last told. */
  restored: string[]
  /** Signature of what the model was last told. */
  told: string
}

const key = (sid: string) => `steerplan:${sid}`
export const EDIT_MAX = 300

export function loadSteer(ctx: Ctx, sid: string): Steer {
  try {
    const s = JSON.parse(kvGet(ctx.db, key(sid)) || '{}') as Partial<Steer>
    return { paused: !!s.paused, ...(s.pausedAt ? { pausedAt: s.pausedAt } : {}), ...(s.card ? { card: s.card } : {}), skip: Array.isArray(s.skip) ? s.skip : [], edit: s.edit && typeof s.edit === 'object' ? s.edit : {}, restored: Array.isArray(s.restored) ? s.restored : [], told: s.told ?? '' }
  } catch { return { paused: false, skip: [], edit: {}, restored: [], told: '' } }
}
export const saveSteer = (ctx: Ctx, sid: string, s: Steer): void => kvSet(ctx.db, key(sid), JSON.stringify(s))

/** The chat's newest plan card (the one the owner sees at the top of the thread). */
export const latestCard = (ctx: Ctx, agentId: string, sid: string): (Entry & { body: Extract<Entry['body'], { kind: 'plan' }> }) | undefined =>
  [...ctx.tx.page(agentId, undefined, 200, sid)].reverse().find((e): e is Entry & { body: Extract<Entry['body'], { kind: 'plan' }> } => e.body.kind === 'plan')

const met = (todos: DagStep[], id: string) => { const s = todos.find((t) => t.id === id)?.status; return s === 'completed' || s === 'cancelled' }
const stateOf = (t: DagStep, todos: DagStep[]): PlanItem['state'] =>
  t.status === 'pending' ? (t.dependsOn.every((d) => met(todos, d)) ? 'ready' : 'waiting') : t.status

/** Show the owner-edited steps on the card; the card items align with the checkpoint's by id. */
function paint(ctx: Ctx, card: Entry, todos: DagStep[], st: Steer): void {
  const body = card.body as Extract<Entry['body'], { kind: 'plan' }>
  const items = body.todos.map((it, i) => {
    const id = it.id ?? String(i + 1)
    const s = todos.find((t) => t.id === id)
    if (!s) return it
    const { skipped: _s, edited: _e, reason: _r, ...rest } = it
    const skipped = st.skip.includes(id) && s.status === 'cancelled'
    return { ...rest, content: s.content, status: s.status, state: stateOf(s, todos), ...(skipped ? { skipped: true, reason: 'Skipped by you' } : it.reason && !it.skipped ? { reason: it.reason } : {}), ...(st.edit[id] !== undefined && s.content === st.edit[id] ? { edited: true } : {}) }
  })
  ctx.tx.update(card.entryId, { todos: items })
}

/**
 * Write the owner's choices onto the checkpoint and the card, and return what the model has not been told yet.
 * Safe to run at every boundary: a model that rewrites its list with a skipped step pending (or the old text) is put back and told again.
 */
export function apply(ctx: Ctx, agentId: string, mSid: string, tSid: string): string[] {
  const st = loadSteer(ctx, mSid)
  const card = latestCard(ctx, agentId, tSid)
  if (card && st.card !== card.entryId) { st.card = card.entryId; st.skip = []; st.edit = {}; st.restored = []; st.told = '' }
  const cp = loadCheckpoint(ctx.db, agentId)
  if (!cp || cp.sessionId !== mSid) { saveSteer(ctx, mSid, st); return [] }
  let diverged = false
  const todos = cp.todos.map((s) => {
    let n = s
    if (st.skip.includes(s.id) && s.status !== 'completed' && s.status !== 'cancelled') { n = { ...n, status: 'cancelled', result: 'Skipped by the owner' }; diverged = true }
    const e = st.edit[s.id]
    if (e !== undefined && s.status !== 'completed' && s.content !== e) { n = { ...n, content: e }; diverged = true }
    return n
  })
  if (diverged) saveCheckpoint(ctx.db, agentId, { ...cp, todos })
  if (card) paint(ctx, card, todos, st)
  const live = (id: string) => todos.find((t) => t.id === id)
  const skips = st.skip.filter((id) => live(id)?.status === 'cancelled')
  const edits = Object.entries(st.edit).filter(([id, text]) => live(id) && live(id)!.content === text)
  const back = st.restored.filter((id) => live(id) && !st.skip.includes(id))
  const sig = JSON.stringify([skips, edits, back])
  const fresh = sig !== st.told && (skips.length || edits.length || back.length)
  if (fresh || diverged) st.told = sig
  st.restored = st.restored.filter((id) => !back.includes(id))
  saveSteer(ctx, mSid, st)
  if (!fresh && !diverged) return []
  const q = (id: string) => `${id} "${live(id)!.content}"`
  return [[
    '<owner-plan-changes>',
    'The owner changed your plan while you worked. These changes are binding; follow them from your next step.',
    ...skips.map((id) => `- Skip ${q(id)}: the owner removed it. Do not run it and do not mark it pending again; it counts as cancelled.`),
    ...edits.map(([id, text]) => `- ${id} now reads: "${text}". Do that instead of the earlier wording.`),
    ...back.map((id) => `- ${q(id)} is back in the plan.`),
    'Send the plan again with todo_write so it shows these changes (skipped steps cancelled, edited text as written), then continue at the first unfinished step.',
    '</owner-plan-changes>',
  ].join('\n')]
}

/** The step the owner is changing must exist in this chat's open plan and not have started. */
function target(ctx: Ctx, agentId: string, sid: string, id: string, allow: 'pending' | 'cancelled'): { st: Steer; cp: NonNullable<ReturnType<typeof loadCheckpoint>> } {
  const cp = loadCheckpoint(ctx.db, agentId)
  if (!cp || cp.sessionId !== sid) throw new HttpError(409, 'There is no open plan in this chat.')
  const step = cp.todos.find((t) => t.id === id)
  if (!step) throw new HttpError(404, 'That step is not in the plan.')
  if (step.status !== allow) throw new HttpError(409, allow === 'pending' ? 'That step has already started, so it can no longer be changed.' : 'That step is not skipped.')
  const st = loadSteer(ctx, sid)
  const card = latestCard(ctx, agentId, sid)
  if (card && st.card !== card.entryId) { st.card = card.entryId; st.skip = []; st.edit = {}; st.restored = []; st.told = '' }
  return { st, cp }
}

export function skipStep(ctx: Ctx, agentId: string, sid: string, id: string, skip: boolean): void {
  const { st, cp } = target(ctx, agentId, sid, id, skip ? 'pending' : 'cancelled')
  if (!skip && !st.skip.includes(id)) throw new HttpError(409, 'The Bot, not you, left that step out; it stays out.')
  if (skip) { st.skip = [...new Set([...st.skip, id])]; st.restored = st.restored.filter((x) => x !== id) }
  else {
    st.skip = st.skip.filter((x) => x !== id); st.restored = [...new Set([...st.restored, id])]
    saveCheckpoint(ctx.db, agentId, { ...cp, todos: cp.todos.map((t) => (t.id === id ? { ...t, status: 'pending' as const, result: undefined } : t)) })
  }
  saveSteer(ctx, sid, st)
  apply(ctx, agentId, sid, sid)
}

export function editStep(ctx: Ctx, agentId: string, sid: string, id: string, text: string): void {
  const { st } = target(ctx, agentId, sid, id, 'pending')
  const t = text.trim().replace(/\s+/g, ' ').slice(0, EDIT_MAX)
  if (!t) throw new HttpError(400, 'A step needs some text.')
  st.edit = { ...st.edit, [id]: t }
  saveSteer(ctx, sid, st)
  apply(ctx, agentId, sid, sid)
}

/** The card's pause marker; `held` = the loop is waiting at a boundary. */
export function markPause(ctx: Ctx, agentId: string, sid: string, pause: 'next' | 'held' | undefined): void {
  const card = latestCard(ctx, agentId, sid)
  if (card && card.body.pause !== pause) ctx.tx.update(card.entryId, { pause } as never)
}

