import type { Entry, PlanItem } from '@boathouse/protocol'
import { effectsOf, forgetEffects, ledgerEffects, loadCheckpoint, openSteps, saveCheckpoint, stepsFrom, type Checkpoint, type DagStep } from '../../checkpoint.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { HttpError, uid } from '../../util.js'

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
  /** Lines for the model about changes that skip/edit do not cover (retry, add, remove, move, replan answers), told at the next boundary or turn. */
  outbox: string[]
  /** Steps the owner took out and steps the owner added: put back if the model rewrites its list without them. */
  removed: string[]
  added: (DagStep & { after?: string })[]
  /** A replan in flight: the plan to fall back to, the owner's words, and the message that carries the request. */
  replan?: { status: 'asking' | 'proposed'; since: number; base: PlanItem[]; cardId: string; messageId: string; ask: string }
}

const key = (sid: string) => `steerplan:${sid}`
export const EDIT_MAX = 300

export function loadSteer(ctx: Ctx, sid: string): Steer {
  try {
    const s = JSON.parse(kvGet(ctx.db, key(sid)) || '{}') as Partial<Steer>
    return { paused: !!s.paused, ...(s.pausedAt ? { pausedAt: s.pausedAt } : {}), ...(s.card ? { card: s.card } : {}), skip: Array.isArray(s.skip) ? s.skip : [], edit: s.edit && typeof s.edit === 'object' ? s.edit : {}, restored: Array.isArray(s.restored) ? s.restored : [], told: s.told ?? '', outbox: Array.isArray(s.outbox) ? s.outbox : [], removed: Array.isArray(s.removed) ? s.removed : [], added: Array.isArray(s.added) ? s.added : [], ...(s.replan ? { replan: s.replan } : {}) }
  } catch { return { paused: false, skip: [], edit: {}, restored: [], told: '', outbox: [], removed: [], added: [] } }
}
export const saveSteer = (ctx: Ctx, sid: string, s: Steer): void => kvSet(ctx.db, key(sid), JSON.stringify(s))

/** The chat's newest plan card (the one the owner sees at the top of the thread). */
export const latestCard = (ctx: Ctx, agentId: string, sid: string): (Entry & { body: Extract<Entry['body'], { kind: 'plan' }> }) | undefined =>
  [...ctx.tx.page(agentId, undefined, 200, sid)].reverse().find((e): e is Entry & { body: Extract<Entry['body'], { kind: 'plan' }> } => e.body.kind === 'plan')

const met = (todos: DagStep[], id: string) => { const s = todos.find((t) => t.id === id)?.status; return s === 'completed' || s === 'cancelled' }
const stateOf = (t: DagStep, todos: DagStep[]): PlanItem['state'] =>
  t.status === 'pending' ? (t.dependsOn.every((d) => met(todos, d)) ? 'ready' : 'waiting') : t.status

export type Card = Entry & { body: Extract<Entry['body'], { kind: 'plan' }> }

/** The card's steps, one per checkpoint step, in the checkpoint's order (so add, remove and move show at once). */
export function itemsOf(todos: DagStep[], st: Steer, was: PlanItem[] = []): PlanItem[] {
  const prev = new Map(was.map((it, i) => [it.id ?? String(i + 1), it]))
  return todos.map((s) => {
    const it = prev.get(s.id)
    const same = it?.status === s.status
    const skipped = st.skip.includes(s.id) && s.status === 'cancelled'
    return {
      content: s.content, status: s.status, id: s.id, dependsOn: s.dependsOn, state: stateOf(s, todos),
      ...(s.result ? { result: s.result } : {}),
      ...(skipped ? { skipped: true, reason: 'Skipped by you' } : same && it?.reason ? { reason: it.reason } : {}),
      ...(same && it?.blockedBy ? { blockedBy: it.blockedBy } : {}),
      ...(st.edit[s.id] !== undefined && s.content === st.edit[s.id] ? { edited: true } : {}),
    }
  })
}

/** Show the owner-edited steps on the card. */
function paint(ctx: Ctx, card: Entry, todos: DagStep[], st: Steer): void {
  const body = card.body as Extract<Entry['body'], { kind: 'plan' }>
  ctx.tx.update(card.entryId, { todos: itemsOf(todos, st, body.todos) })
}

/** A new plan card drops the owner's choices that belonged to the old one (a replan in flight follows its own card). */
function forCard(st: Steer, card: Entry | undefined): void {
  if (!card || st.card === card.entryId) return
  st.card = card.entryId; st.skip = []; st.edit = {}; st.restored = []; st.told = ''; st.outbox = []; st.removed = []; st.added = []
  if (st.replan && st.replan.cardId !== card.entryId) delete st.replan
}

/** The numbered plan as the model should see it. */
export const listing = (todos: DagStep[]): string =>
  todos.map((t, i) => `${i + 1}. ${t.id} [${t.status}] ${t.content}${t.dependsOn.length ? ` (after ${t.dependsOn.join(', ')})` : ''}`).join('\n')

/**
 * Write the owner's choices onto the checkpoint and the card, and return what the model has not been told yet (with `deliver`, the default).
 * Safe to run at every boundary: a model that rewrites its list with a skipped step pending (or the old text) is put back and told again.
 * The routes call it with `deliver: false` so what they change is still there to be told at the next boundary.
 */
export function apply(ctx: Ctx, agentId: string, mSid: string, tSid: string, deliver = true): string[] {
  const st = loadSteer(ctx, mSid)
  const card = latestCard(ctx, agentId, tSid)
  forCard(st, card)
  const cp = loadCheckpoint(ctx.db, agentId)
  if (!cp || cp.sessionId !== mSid) { saveSteer(ctx, mSid, st); return [] }
  let diverged = false
  let list = cp.todos
  if (st.removed.some((id) => list.some((t) => t.id === id))) { list = withoutSteps(list, st.removed); diverged = true }
  for (const a of st.added) {
    if (list.some((t) => t.id === a.id)) continue
    const { after, ...step } = a
    const at = after ? list.findIndex((t) => t.id === after) : -1
    list = at >= 0 ? [...list.slice(0, at + 1), step, ...list.slice(at + 1)] : [...list, step]
    diverged = true
  }
  const todos = list.map((s) => {
    let n = s
    if (st.skip.includes(s.id) && s.status !== 'completed' && s.status !== 'cancelled') { n = { ...n, status: 'cancelled', result: 'Skipped by the owner' }; diverged = true }
    const e = st.edit[s.id]
    if (e !== undefined && s.status !== 'completed' && s.content !== e) { n = { ...n, content: e }; diverged = true }
    return n
  })
  if (diverged) saveCheckpoint(ctx.db, agentId, { ...cp, todos })
  if (card) paint(ctx, card, todos, st)
  if (!deliver) { saveSteer(ctx, mSid, st); return [] }
  const live = (id: string) => todos.find((t) => t.id === id)
  const skips = st.skip.filter((id) => live(id)?.status === 'cancelled')
  const edits = Object.entries(st.edit).filter(([id, text]) => live(id) && live(id)!.content === text)
  const back = st.restored.filter((id) => live(id) && !st.skip.includes(id))
  const sig = JSON.stringify([skips, edits, back])
  const fresh = sig !== st.told && (skips.length || edits.length || back.length)
  if (fresh || diverged) st.told = sig
  st.restored = st.restored.filter((id) => !back.includes(id))
  const q = (id: string) => `${id} "${live(id)!.content}"`
  const lines = [
    ...(fresh || diverged ? [
      ...skips.map((id) => `- Skip ${q(id)}: the owner removed it. Do not run it and do not mark it pending again; it counts as cancelled.`),
      ...edits.map(([id, text]) => `- ${id} now reads: "${text}". Do that instead of the earlier wording.`),
      ...back.map((id) => `- ${q(id)} is back in the plan.`),
    ] : []),
    ...(diverged && (st.removed.length || st.added.length) ? [...st.removed.filter((id) => !live(id)).map((id) => `- ${id} was removed by the owner: leave it out.`), ...st.added.filter((a) => live(a.id)).map((a) => `- ${a.id} "${live(a.id)!.content}" was added by the owner: keep it.`)] : []),
  ]
  const out = take(st, lines, todos)
  saveSteer(ctx, mSid, st)
  return out
}

/** The model-facing note for these lines plus whatever waits in the outbox (emptied); none when there is nothing to say. */
function take(st: Steer, lines: string[], todos: DagStep[]): string[] {
  const all = [...new Set([...lines, ...st.outbox])]
  st.outbox = []
  if (!all.length) return []
  return [[
    '<owner-plan-changes>',
    'The owner changed your plan while you worked. These changes are binding; follow them from your next step.',
    ...all,
    `The plan as it stands now:\n${listing(todos)}`,
    'Send the plan again with todo_write so it shows these changes (skipped steps cancelled, edited text as written, added and moved steps where they are), then continue at the first unfinished step.',
    '</owner-plan-changes>',
  ].join('\n')]
}

/** Notes for the owner's next turn when nothing was running: what changed while idle, told once. */
export function pendingNote(ctx: Ctx, agentId: string, mSid: string, tSid: string): string | undefined {
  const st = loadSteer(ctx, mSid)
  const card = latestCard(ctx, agentId, tSid)
  forCard(st, card)
  if (!card || !st.outbox.length) { saveSteer(ctx, mSid, st); return undefined }
  const out = take(st, [], stepsFrom(card.body.todos))
  saveSteer(ctx, mSid, st)
  return out[0]
}

/** What the step ids in `gone` left behind: a step that waited on one now waits on what that one waited on. */
export function withoutSteps(todos: DagStep[], gone: string[]): DagStep[] {
  const drop = new Set(gone)
  const deps = (t: DagStep): string[] => [...new Set(t.dependsOn.flatMap((d) => (drop.has(d) ? deps(todos.find((x) => x.id === d) ?? { ...t, dependsOn: [] }) : [d])))]
  return todos.filter((t) => !drop.has(t.id)).map((t) => ({ ...t, dependsOn: deps(t) }))
}

/** Steps that wait (directly or further down) on `id` and failed because of it go back to pending. */
export function reopen(todos: DagStep[], id: string): DagStep[] {
  const set = new Set([id])
  for (let grew = true; grew;) { grew = false; for (const t of todos) if (!set.has(t.id) && t.status === 'failed' && t.dependsOn.some((d) => set.has(d))) { set.add(t.id); grew = true } }
  return todos.map((t) => (set.has(t.id) && t.id !== id && t.status === 'failed' ? { ...t, status: 'pending' as const, result: undefined } : t))
}

export interface Plan { cp: Checkpoint; live: boolean; card?: Card; st: Steer }

/** The chat's plan: the open checkpoint while one exists, else what the card shows (a run that has ended keeps only the card). */
export function open(ctx: Ctx, agentId: string, sid: string): Plan {
  const card = latestCard(ctx, agentId, sid)
  const cp = loadCheckpoint(ctx.db, agentId)
  const st = loadSteer(ctx, sid)
  forCard(st, card)
  if (cp && cp.sessionId === sid) return { cp, live: true, card, st }
  if (!card) throw new HttpError(409, 'There is no open plan in this chat.')
  return { cp: { sessionId: sid, source: 'user', todos: stepsFrom(card.body.todos), effects: ledgerEffects(ctx.db, agentId, sid) }, live: false, card, st }
}

/** Save the new list to the checkpoint (while a run has one) and the card, and keep the owner's choices. */
export function commit(ctx: Ctx, agentId: string, sid: string, p: Plan, todos: DagStep[], effects = p.cp.effects): void {
  if (p.live) saveCheckpoint(ctx.db, agentId, { ...p.cp, todos, effects })
  if (p.card) paint(ctx, p.card, todos, p.st)
  saveSteer(ctx, sid, p.st)
}

const stepOf = (p: Plan, id: string): DagStep => {
  const s = p.cp.todos.find((t) => t.id === id)
  if (!s) throw new HttpError(404, 'That step is not in the plan.')
  return s
}
const clean = (text: string): string => {
  const t = text.trim().replace(/\s+/g, ' ').slice(0, EDIT_MAX)
  if (!t) throw new HttpError(400, 'A step needs some text.')
  return t
}
const q = (s: DagStep) => `${s.id} "${s.content}"`
const started = 'That step has already started, so it can no longer be changed.'
/** A step that has not run: not started, or the one that failed. */
const editable = (s: DagStep) => s.status === 'pending' || s.status === 'failed'

export function skipStep(ctx: Ctx, agentId: string, sid: string, id: string, skip: boolean): void {
  const p = open(ctx, agentId, sid)
  const step = stepOf(p, id)
  const { st } = p
  if (skip ? !editable(step) : step.status !== 'cancelled') throw new HttpError(409, skip ? started : 'That step is not skipped.')
  if (!skip && !st.skip.includes(id)) throw new HttpError(409, 'The Bot, not you, left that step out; it stays out.')
  let todos = p.cp.todos
  if (skip) {
    st.skip = [...new Set([...st.skip, id])]; st.restored = st.restored.filter((x) => x !== id)
    todos = reopen(todos.map((t) => (t.id === id ? { ...t, status: 'cancelled' as const, result: 'Skipped by the owner' } : t)), id) // what waited on a failed step goes on without it
    if (!p.live) st.outbox.push(`- Skip ${q(step)}: the owner removed it. Do not run it; it counts as cancelled.`)
  } else {
    st.skip = st.skip.filter((x) => x !== id); st.restored = [...new Set([...st.restored, id])]
    todos = todos.map((t) => (t.id === id ? { ...t, status: 'pending' as const, result: undefined } : t))
    if (!p.live) st.outbox.push(`- ${q(step)} is back in the plan.`)
  }
  commit(ctx, agentId, sid, p, todos)
}

export function editStep(ctx: Ctx, agentId: string, sid: string, id: string, text: string): void {
  const p = open(ctx, agentId, sid)
  const step = stepOf(p, id)
  if (!editable(step)) throw new HttpError(409, started)
  const t = clean(text)
  p.st.edit = { ...p.st.edit, [id]: t }
  if (!p.live) p.st.outbox.push(`- ${id} now reads: "${t}". Do that instead of the earlier wording.`)
  commit(ctx, agentId, sid, p, p.cp.todos.map((s) => (s.id === id ? { ...s, content: t } : s)))
}

const verb = (key: string) => key.slice(0, Math.max(key.indexOf(':'), 0) || key.length).replace(/_/g, ' ')

/**
 * Run a failed step again (after changing its text, when `text` is given): it and the steps that failed because of it go back to pending.
 * A step that already did something that cannot be undone asks first. Without a run, a new owner turn in the same chat carries on.
 */
export async function retryStep(ctx: Ctx, agentId: string, sid: string, id: string, o: { text?: string; confirm?: boolean } = {}): Promise<{ confirm?: string }> {
  const p = open(ctx, agentId, sid)
  const step = stepOf(p, id)
  if (step.status !== 'failed') throw new HttpError(409, 'Only a step that failed can be retried.')
  const text = o.text !== undefined ? clean(o.text) : undefined
  const fx = effectsOf(ctx.db, agentId, sid, id)
  if (fx.length && !o.confirm) {
    const e = fx[fx.length - 1]!
    return { confirm: `This step already ran ${verb(e.key)}${e.result ? ` (${e.result.replace(/\s+/g, ' ').slice(0, 80)})` : ''}. Run it again?` }
  }
  const { st } = p
  if (text !== undefined) st.edit = { ...st.edit, [id]: text }
  if (fx.length) forgetEffects(ctx.db, agentId, sid, id)
  const content = text ?? step.content
  const todos = reopen(p.cp.todos.map((t) => (t.id === id ? { ...t, content, status: 'pending' as const, result: undefined } : t)), id)
  st.skip = st.skip.filter((x) => x !== id)
  st.outbox.push(`- Retry ${id} "${content}": the owner wants it run again. It is pending again, and so is anything that waited on it.${fx.length ? ' The owner confirmed it may repeat what it already did.' : ''}`)
  const effects = p.cp.effects.filter((e) => e.step !== id)
  commit(ctx, agentId, sid, p, todos, effects)
  if (!ctx.loop.hasActiveRun(agentId)) {
    if (!p.live) saveCheckpoint(ctx.db, agentId, { ...p.cp, todos, effects }) // the new turn resumes this plan, not a blank one
    await ctx.loop.sendPrompt({ agentId, messageId: uid(), text: `Retry step ${p.cp.todos.findIndex((t) => t.id === id) + 1}: ${content}`, initiator: 'user', keepPlan: true, sessionId: sid })
  }
  return {}
}

const MAX_STEPS = 50
/** A new step after `after` (the end when absent); `chain` makes it wait for that step. */
export function addStep(ctx: Ctx, agentId: string, sid: string, text: string, after?: string, chain = false): string {
  const p = open(ctx, agentId, sid)
  const t = clean(text)
  if (p.cp.todos.length >= MAX_STEPS) throw new HttpError(409, `A plan can have at most ${MAX_STEPS} steps.`)
  const prev = after ? stepOf(p, after) : p.cp.todos[p.cp.todos.length - 1]
  let n = 1
  while (p.cp.todos.some((s) => s.id === `o${n}`) || p.st.removed.includes(`o${n}`)) n++
  const step: DagStep = { id: `o${n}`, content: t, status: 'pending', dependsOn: chain && prev ? [prev.id] : [] }
  const at = prev ? p.cp.todos.indexOf(prev) + 1 : p.cp.todos.length
  p.st.added = [...p.st.added, { ...step, ...(prev ? { after: prev.id } : {}) }]
  p.st.outbox.push(`- Added step ${step.id} "${t}"${prev ? ` after ${prev.id}` : ''}${step.dependsOn.length ? `, and it waits for ${prev!.id}` : ''}.`)
  commit(ctx, agentId, sid, p, [...p.cp.todos.slice(0, at), step, ...p.cp.todos.slice(at)])
  return step.id
}

/** Take out a step that has not started (pending or skipped). */
export function removeStep(ctx: Ctx, agentId: string, sid: string, id: string): void {
  const p = open(ctx, agentId, sid)
  const step = stepOf(p, id)
  if (step.status !== 'pending' && step.status !== 'cancelled') throw new HttpError(409, 'That step has already started or finished, so it stays in the plan.')
  const { st } = p
  st.removed = [...new Set([...st.removed, id])]
  st.added = st.added.filter((a) => a.id !== id); st.skip = st.skip.filter((x) => x !== id); st.restored = st.restored.filter((x) => x !== id)
  delete st.edit[id]
  st.outbox.push(`- Removed ${q(step)}: the owner took it out of the plan. Do not run it and do not add it back.`)
  commit(ctx, agentId, sid, p, withoutSteps(p.cp.todos, [id]))
}

/** Swap a step that has not started with its neighbour, which must not have started either. */
export function moveStep(ctx: Ctx, agentId: string, sid: string, id: string, dir: 'up' | 'down'): void {
  const p = open(ctx, agentId, sid)
  const todos = [...p.cp.todos]
  const i = todos.findIndex((t) => t.id === id)
  if (i < 0) throw new HttpError(404, 'That step is not in the plan.')
  const j = dir === 'up' ? i - 1 : i + 1
  const free = (t?: DagStep) => !!t && (t.status === 'pending' || t.status === 'cancelled')
  if (!free(todos[i]) || !free(todos[j])) throw new HttpError(409, 'Only steps that have not started can be moved, and not past one that has.')
  ;[todos[i], todos[j]] = [todos[j]!, todos[i]!]
  p.st.outbox.push(`- Moved ${q(todos[j]!)} ${dir}, now step ${j + 1}.`)
  commit(ctx, agentId, sid, p, todos)
}

/** Keep every finished step as it was; the proposal decides the rest. Done steps the proposal left out come first. */
export function mergeReplan(base: PlanItem[], proposed: PlanItem[]): DagStep[] {
  const was = stepsFrom(base)
  const done = new Map(was.filter((t) => t.status === 'completed').map((t) => [t.id, t]))
  const next = stepsFrom(proposed).map((t) => done.get(t.id) ?? (t.status === 'in_progress' ? { ...t, status: 'pending' as const } : t)) // todo_write starts what is ready; a proposal starts nothing
  const out = [...[...done.values()].filter((d) => !next.some((t) => t.id === d.id)), ...next]
  const ids = new Set(out.map((t) => t.id))
  return out.map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => ids.has(d) && d !== t.id) }))
}

/** Ask the Bot for a revised plan; what it writes comes back as a proposal on the card, not as the plan. */
export async function askReplan(ctx: Ctx, agentId: string, sid: string, text: string): Promise<void> {
  if (ctx.loop.hasActiveRun(agentId)) throw new HttpError(409, 'The Bot is still running. Stop it, or wait for it to finish, then ask it to replan.')
  const p = open(ctx, agentId, sid)
  if (!p.card) throw new HttpError(409, 'There is no open plan in this chat.')
  const ask = text.trim().replace(/\s+/g, ' ').slice(0, 1000)
  const messageId = uid()
  const before = p.st.replan
  p.st.replan = { status: 'asking', since: Date.now(), base: p.card.body.todos, cardId: p.card.entryId, messageId, ask }
  saveSteer(ctx, sid, p.st)
  ctx.tx.update(p.card.entryId, { replan: { status: 'asking', ...(ask ? { ask } : {}) } } as never)
  try {
    if (!p.live) saveCheckpoint(ctx.db, agentId, p.cp)
    await ctx.loop.sendPrompt({ agentId, messageId, text: ask ? `Replan: ${ask}` : 'Replan this plan.', initiator: 'user', keepPlan: true, sessionId: sid })
  } catch (e) {
    const st = loadSteer(ctx, sid)
    if (before) st.replan = before; else delete st.replan
    saveSteer(ctx, sid, st)
    ctx.tx.update(p.card.entryId, { replan: undefined } as never)
    throw e
  }
}

/** What the replan turn is told (a note on the owner's message). */
export function replanNote(ctx: Ctx, agentId: string, mSid: string, tSid: string, messageId?: string): string | undefined {
  const r = loadSteer(ctx, mSid).replan
  const card = latestCard(ctx, agentId, tSid)
  if (r?.status !== 'asking' || !card || r.messageId !== messageId) return undefined
  return [
    '<replan-request>',
    `The owner wants a revised plan${r.ask ? `: "${r.ask}"` : '; the current one needs changing'}. The plan as it stands:`,
    listing(stepsFrom(card.body.todos)),
    'Answer with one todo_write that holds the whole revised plan, and nothing else: run no step and no other tool, and do not carry on with the work.',
    'Keep every completed step exactly as it is, with its id. Reuse the ids of steps you keep. Change, add, remove or reorder only steps that are not done. The owner will review it before it is used.',
    '</replan-request>',
  ].join('\n')
}

/** Once the Bot's todo_write has landed on a new card: make it the proposal (done steps kept), and put the plan back until the owner answers. */
export function captureProposal(ctx: Ctx, agentId: string, mSid: string, tSid: string): boolean {
  const st = loadSteer(ctx, mSid)
  const r = st.replan
  if (r?.status !== 'asking') return false
  const card = latestCard(ctx, agentId, tSid)
  if (!card || card.entryId === r.cardId) return false
  const merged = mergeReplan(r.base, card.body.todos)
  ctx.tx.update(card.entryId, { todos: itemsOf(merged, { ...st, skip: [], edit: {} }), replan: { status: 'proposed', base: r.base, ...(r.ask ? { ask: r.ask } : {}) } } as never)
  const cp = loadCheckpoint(ctx.db, agentId)
  if (cp && cp.sessionId === mSid) saveCheckpoint(ctx.db, agentId, { ...cp, todos: stepsFrom(r.base) }) // the plan in force is still the old one
  st.replan = { ...r, status: 'proposed', cardId: card.entryId }
  st.card = card.entryId
  saveSteer(ctx, mSid, st)
  return true
}

/** The turn ended: a replan that got no todo_write is dropped with a word to the owner. */
export function dropUnanswered(ctx: Ctx, agentId: string, mSid: string, tSid: string): void {
  const st = loadSteer(ctx, mSid)
  if (st.replan?.status !== 'asking') return
  ctx.tx.update(st.replan.cardId, { replan: undefined } as never)
  ctx.tx.add(agentId, tSid, { kind: 'notice', text: 'The Bot did not send a new plan, so the plan is unchanged.' })
  delete st.replan
  saveSteer(ctx, mSid, st)
}

/** Use the Bot's proposal (the card already holds it, with the finished steps kept) or keep the plan as it was. */
export function answerReplan(ctx: Ctx, agentId: string, sid: string, accept: boolean): void {
  const st = loadSteer(ctx, sid)
  const r = st.replan
  const card = latestCard(ctx, agentId, sid)
  if (r?.status !== 'proposed' || !card || card.entryId !== r.cardId) throw new HttpError(409, 'There is no new plan waiting for your answer.')
  const items = accept ? card.body.todos : r.base
  const todos = stepsFrom(items)
  st.skip = []; st.edit = {}; st.restored = []; st.told = ''; st.removed = []; st.added = []; st.outbox = []
  st.outbox.push(accept ? '- The owner accepted your revised plan. Done steps and their results are unchanged.' : '- The owner kept the earlier plan; your proposal was not used.')
  delete st.replan
  ctx.tx.update(card.entryId, { todos: itemsOf(todos, st, items), replan: undefined } as never)
  const cp = loadCheckpoint(ctx.db, agentId)
  if (cp && cp.sessionId === sid) saveCheckpoint(ctx.db, agentId, { ...cp, todos })
  saveSteer(ctx, sid, st)
}

/** The card's pause marker; `held` = the loop is waiting at a boundary. */
export function markPause(ctx: Ctx, agentId: string, sid: string, pause: 'next' | 'held' | undefined): void {
  const card = latestCard(ctx, agentId, sid)
  if (card && card.body.pause !== pause) ctx.tx.update(card.entryId, { pause } as never)
}


// ---- Plan drift: keep the plan true when the Bot moves on without updating it ----

const DAY = 24 * 3600_000
const isOpen = (t: { status: string }) => t.status === 'pending' || t.status === 'in_progress'
/** The chat's newest plan card while it still has unfinished steps (a day or less old, not a replan proposal). */
export function livePlan(ctx: Ctx, agentId: string, tSid: string): Card | undefined {
  const card = latestCard(ctx, agentId, tSid)
  return card && !card.body.replan && card.createdAt > Date.now() - DAY && card.body.todos.some(isOpen) ? card : undefined
}

const listingOf = (card: Card): string => {
  const rows = card.body.todos.slice(0, 15).map((t, i) => `${i + 1}. ${t.id ?? i + 1} [${t.status}] ${t.content.slice(0, 100)}`)
  return rows.join('\n') + (card.body.todos.length > 15 ? `\n(${card.body.todos.length - 15} more)` : '')
}
const UPDATE = 'Keep it true with todo_write (the whole list): finished steps completed, steps that no longer apply cancelled, new work added as steps.'

/** A reminder for a turn that starts while the plan is still open: the plan only changes when the model sends it, and a new turn forgets to. */
export function planReminder(ctx: Ctx, agentId: string, tSid: string): string | undefined {
  const card = livePlan(ctx, agentId, tSid)
  return card ? `<open-plan>\nYour plan is still open:\n${listingOf(card)}\n${UPDATE}\n</open-plan>` : undefined
}

/** The owner steered into a running turn: the next boundary asks for a plan revision, once. */
const reviseKey = (sid: string) => `planrevise:${sid}`
export function askRevise(ctx: Ctx, agentId: string, tSid: string): void {
  if (livePlan(ctx, agentId, tSid)) kvSet(ctx.db, reviseKey(tSid), '1')
}
export function takeRevise(ctx: Ctx, agentId: string, tSid: string): string | undefined {
  if (!kvGet(ctx.db, reviseKey(tSid))) return undefined
  kvSet(ctx.db, reviseKey(tSid), '')
  const card = livePlan(ctx, agentId, tSid)
  return card ? `<plan-check>\nThe owner sent a message while your plan was open. If it changes the work, revise the plan before your next step:\n${listingOf(card)}\n${UPDATE}\n</plan-check>` : undefined
}

/** The steps that are left, for the two notes below: the running ones first, five lines at most, since every line is model input in a long run. */
const openListing = (card: Card): string => {
  const left = card.body.todos.filter(isOpen).sort((a, b) => Number(b.status === 'in_progress') - Number(a.status === 'in_progress'))
  return left.slice(0, 5).map((t) => `${t.id ? `${t.id} ` : ''}[${t.status}] ${t.content.slice(0, 80)}`).join('\n') + (left.length > 5 ? `\n(${left.length - 5} more)` : '')
}

/** Tool rounds a turn may run with its open plan unchanged before it is asked about it: 6, then 12, then 24. Three asks a turn at most. */
export const STALE_ROUNDS = 6
const STALE_ASKS = 3
const stale = new Map<string, { since: number; sig: string; at: number; asks: number }>()
/**
 * Called at every step boundary; one note when the plan went unchanged for too many rounds (the step finished long ago and nobody said so).
 * It only asks: rounds passing say nothing about what is done, so no status changes here.
 * Not for a plan the owner stopped, unless a retry or a replan carries it on: then its checkpoint is live again, and the card reads stopped only until the Bot's next todo_write.
 */
export function staleCheck(ctx: Ctx, agentId: string, tSid: string, round: number, since: number): string | undefined {
  const card = livePlan(ctx, agentId, tSid)
  if (!card || (card.body.stopped && !openSteps(loadCheckpoint(ctx.db, agentId), tSid).length)) return undefined
  const sig = JSON.stringify([card.entryId, ...card.body.todos.map((t) => [t.id, t.status, t.content])])
  const s = stale.get(tSid)
  if (!s || s.since !== since) { stale.set(tSid, { since, sig, at: round, asks: 0 }); return undefined }
  if (s.sig !== sig) { s.sig = sig; s.at = round; return undefined } // the Bot or the owner just changed it
  const n = round - s.at
  if (s.asks >= STALE_ASKS || n < STALE_ROUNDS << s.asks) return undefined
  s.at = round; s.asks++
  return `<plan-check>\nYou have run ${n} tool rounds without changing your plan. If a step is really done, update it now; if it is still running, carry on.\n${openListing(card)}\n${UPDATE}\n</plan-check>`
}
export const forgetStale = (tSid: string): void => void stale.delete(tSid)

/** Background work ended or stalled while the plan is open: the turn that reads it is reminded of the plan. No status changes. Not for a plan the owner stopped: a job that ends later is no reason to go on with it. */
export function wakeReminder(ctx: Ctx, agentId: string, tSid: string): string | undefined {
  const card = livePlan(ctx, agentId, tSid)
  return card && !card.body.stopped ? `<open-plan>\nYour plan is still open, and this finishes no step by itself. Check it against the plan first.\n${openListing(card)}\n${UPDATE}\n</open-plan>` : undefined
}

/** worker (or task) id → step id, per plan card. */
const linkKey = (card: string) => `planlink:${card}`
const links = (ctx: Ctx, card: string): Record<string, string> => { try { return JSON.parse(kvGet(ctx.db, linkKey(card)) || '{}') } catch { return {} } }

/** A background worker started while a step was running: that step is the worker's. A follow-up to the same worker keeps its step. */
export function linkTask(ctx: Ctx, task: { agentId: string; sessionId?: string; worker?: string; id: string; kind: string }): void {
  if (task.kind !== 'subagent') return
  const sid = task.sessionId ?? ctx.agents.get(task.agentId)?.currentSessionId
  const card = sid ? livePlan(ctx, task.agentId, sid) : undefined
  if (!card) return
  const key = task.worker ?? task.id
  const have = links(ctx, card.entryId)
  if (have[key]) return
  const taken = new Set(Object.values(have))
  const step = card.body.todos.find((t) => t.status === 'in_progress' && t.id && !taken.has(t.id))
  if (step?.id) kvSet(ctx.db, linkKey(card.entryId), JSON.stringify({ ...have, [key]: step.id }))
}

const brief = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 160)
/** The worker ended: its step, if still running, is done (or failed). Returns the line for the Bot's wake message; the plan itself is listed when that message is read (`wakeNotes`). */
export function settleTask(ctx: Ctx, task: { agentId: string; sessionId?: string; worker?: string; id: string; kind: string; result?: string }, status: 'done' | 'failed'): string | undefined {
  if (task.kind !== 'subagent') return undefined
  const sid = task.sessionId ?? ctx.agents.get(task.agentId)?.currentSessionId
  const card = sid ? latestCard(ctx, task.agentId, sid) : undefined
  const id = card ? links(ctx, card.entryId)[task.worker ?? task.id] : undefined
  const step = card?.body.todos.find((t) => t.id === id)
  if (!sid || !card || !id || !step || step.status !== 'in_progress') return undefined
  try {
    const p = open(ctx, task.agentId, sid)
    const result = brief(task.result ?? '') || undefined
    commit(ctx, task.agentId, sid, p, p.cp.todos.map((t) => (t.id === id && t.status === 'in_progress' ? { ...t, status: status === 'done' ? 'completed' as const : 'failed' as const, ...(result ? { result } : {}) } : t)))
  } catch { return undefined }
  return `<plan-update>The worker you started for step ${id} "${step.content.slice(0, 100)}" ${status === 'done' ? 'finished, so the step is marked completed' : 'failed, so the step is marked failed'}. Check its result against the step; if it is not really done, set the step back with todo_write.</plan-update>`
}
