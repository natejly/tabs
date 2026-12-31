import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'

/**
 * What a routine still owes the owner: the events of runs that have not succeeded yet, the time a plan-limit skip runs again,
 * and the gate script's state. Kept apart from the routine row, which every run rewrites.
 */
export interface Held { ref: string; label: string; text: string; /** A newer event of the same group replaces the older one (it covers it). */ group?: string; gateState?: string; /** It came in, or its run had not begun, while the server was stopping or on hold: the next start runs it by itself, once. Any other event may have a run behind it that did something. */ kept?: true }
export interface Hold { id: string; agentId: string; events: Held[]; resumeAt?: number; /** See `setSlot`. */ slot?: true; gateState?: string }

export const HELD_MAX = 20
const coll = (ctx: Ctx) => ctx.store<Hold>('routinehold')

export const holdOf = (ctx: Ctx, routineId: string): Hold | undefined => coll(ctx).get(routineId)
export const holds = (ctx: Ctx): Hold[] => coll(ctx).list()

function save(ctx: Ctx, h: Hold): void {
  if (!h.events.length && h.resumeAt == null && !h.slot && h.gateState == null) coll(ctx).del(h.id)
  else coll(ctx).put(h)
}
const edit = (ctx: Ctx, routineId: string, agentId: string, f: (h: Hold) => Hold): void => {
  try { save(ctx, f(holdOf(ctx, routineId) ?? { id: routineId, agentId, events: [] })) } catch { /* a closing database must not fail a run */ }
}

type Same = Pick<Held, 'label' | 'text' | 'group'>
const same = (x: Same, e: Same): boolean => (e.group ? x.group === e.group : x.label === e.label && x.text === e.text)

/** Can this event be kept without an older one being let go? */
export function hasRoom(ctx: Ctx, routineId: string, e: Same): boolean {
  const events = holdOf(ctx, routineId)?.events ?? []
  return events.length < HELD_MAX || events.some((x) => same(x, e))
}

/** Keep an event until a run of it succeeds. The same event again (or a newer one of its group) takes the older one's place. */
export function keepEvent(ctx: Ctx, routineId: string, agentId: string, e: Omit<Held, 'ref'> & { ref?: string }): string {
  const held: Held = { ...e, ref: e.ref ?? uid() }
  edit(ctx, routineId, agentId, (h) => ({ ...h, events: [...h.events.filter((x) => !same(x, held)), held].slice(-HELD_MAX) }))
  return held.ref
}

/** These events are done with (the run succeeded, or the owner dismissed them): commit what they carried. */
export function doneEvents(ctx: Ctx, routineId: string, refs: string[] | undefined): void {
  const h = holdOf(ctx, routineId)
  if (!h || !refs?.length) return
  const gone = h.events.filter((x) => refs.includes(x.ref))
  const gateState = gone.map((x) => x.gateState).filter((s) => s !== undefined).at(-1) ?? h.gateState
  edit(ctx, routineId, h.agentId, (x) => ({ ...x, events: x.events.filter((e) => !refs.includes(e.ref)), ...(gateState !== undefined ? { gateState } : {}) }))
}

export const setResume = (ctx: Ctx, routineId: string, agentId: string, at: number | undefined): void => edit(ctx, routineId, agentId, (h) => ({ ...h, resumeAt: at }))
export const setGateState = (ctx: Ctx, routineId: string, agentId: string, state: string): void => edit(ctx, routineId, agentId, (h) => ({ ...h, gateState: state }))

/** Every held event as one, so a "Run now" or a catch-up is a single run. The newest text wins when it does not all fit. */
export function heldPayload(ctx: Ctx, routineId: string, max: number): HeldRun | undefined {
  const events = holdOf(ctx, routineId)?.events
  return events?.length ? asOne(events, max) : undefined
}
export interface HeldRun { label: string; text: string; refs: string[] }
const asOne = (events: Held[], max: number): HeldRun => ({ label: events.at(-1)!.label, text: events.map((e) => e.text).filter(Boolean).join('\n\n').slice(-max), refs: events.map((e) => e.ref) })

/** The events a stop or a hold kept, oldest first, in as few runs as show each one whole. `all`: what else is held goes first, as one. */
export function keptRuns(ctx: Ctx, routineId: string, max: number, all: boolean): HeldRun[] {
  const events = holdOf(ctx, routineId)?.events ?? [], older = all ? events.filter((e) => !e.kept) : []
  const runs = older.length ? [asOne(older, max)] : []
  for (const e of events.filter((x) => x.kept)) {
    const last = runs.at(-1)
    const text = [last?.text, e.text].filter(Boolean).join('\n\n')
    if (last && text.length <= max) Object.assign(last, { label: e.label, text, refs: [...last.refs, e.ref] })
    else runs.push({ label: e.label, text: e.text, refs: [e.ref] })
  }
  return runs
}

/** Marks events as `kept`, or no longer. */
export function setKept(ctx: Ctx, routineId: string, refs: string[] | undefined, kept: boolean): void {
  const h = holdOf(ctx, routineId)
  if (h?.events.some((e) => refs?.includes(e.ref) && !!e.kept !== kept)) edit(ctx, routineId, h.agentId, (x) => ({ ...x, events: x.events.map(({ kept: was, ...e }) => ((refs!.includes(e.ref) ? kept : was) ? { ...e, kept: true } : e)) }))
}
/** A run without an event (a slot of the schedule) that a stop or a hold kept waiting. */
export const setSlot = (ctx: Ctx, routineId: string, agentId: string, slot: true | undefined): void => edit(ctx, routineId, agentId, (h) => ({ ...h, slot }))
/** Does this routine run by itself later, for what it holds? */
export const comesBack = (h: Hold | undefined): boolean => !!h && (h.resumeAt != null || !!h.slot || h.events.some((e) => e.kept))
/** Does it hold an event that no start runs by itself, so only the owner can? What a stop kept runs once the routine is on, and a set time brings all of it. */
export const waitsForOwner = (h: Hold | undefined, on: boolean): boolean => !!h && h.resumeAt == null && h.events.some((e) => !on || !e.kept)
