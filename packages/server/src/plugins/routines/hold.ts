import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'

/**
 * What a routine still owes the owner: the events of runs that have not succeeded yet, the time a plan-limit skip runs again,
 * and the gate script's state. Kept apart from the routine row, which every run rewrites.
 */
export interface Held { ref: string; label: string; text: string; /** A newer event of the same group replaces the older one (it covers it). */ group?: string; gateState?: string; /** Not worth starting by itself after this time (a meeting that has begun). */ until?: number; /** The owner was told that it was skipped. */ told?: boolean }
export interface Hold { id: string; agentId: string; events: Held[]; resumeAt?: number; gateState?: string }

export const HELD_MAX = 20
const coll = (ctx: Ctx) => ctx.store<Hold>('routinehold')

export const holdOf = (ctx: Ctx, routineId: string): Hold | undefined => coll(ctx).get(routineId)
export const holds = (ctx: Ctx): Hold[] => coll(ctx).list()

function save(ctx: Ctx, h: Hold): void {
  if (!h.events.length && h.resumeAt == null && h.gateState == null) coll(ctx).del(h.id)
  else coll(ctx).put(h)
}
const edit = (ctx: Ctx, routineId: string, agentId: string, f: (h: Hold) => Hold): void => {
  try { save(ctx, f(holdOf(ctx, routineId) ?? { id: routineId, agentId, events: [] })) } catch { /* a closing database must not fail a run */ }
}

/** Keep an event until a run of it succeeds. The same event again (or a newer one of its group) takes the older one's place. */
export function keepEvent(ctx: Ctx, routineId: string, agentId: string, e: Omit<Held, 'ref'> & { ref?: string }): string {
  const held: Held = { ...e, ref: e.ref ?? uid() }
  edit(ctx, routineId, agentId, (h) => ({ ...h, events: [...h.events.filter((x) => (held.group ? x.group !== held.group : x.label !== held.label || x.text !== held.text)), held].slice(-HELD_MAX) }))
  return held.ref
}

/** A held event is not what it was (a meeting that moved). */
export const changeEvent = (ctx: Ctx, routineId: string, ref: string, to: Pick<Held, 'text' | 'until'>): void => {
  const h = holdOf(ctx, routineId)
  if (h) edit(ctx, routineId, h.agentId, (x) => ({ ...x, events: x.events.map((e) => (e.ref === ref ? { ...e, ...to } : e)) }))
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

/** Too late for this event to start anything by itself. */
export const isOver = (e: Held, now: number): boolean => e.until !== undefined && e.until <= now

/** Mark the held events that are over as told. True = there was one the owner has not heard about. */
export function tellOver(ctx: Ctx, routineId: string, now: number): boolean {
  const h = holdOf(ctx, routineId)
  if (!h?.events.some((e) => isOver(e, now) && !e.told)) return false
  edit(ctx, routineId, h.agentId, (x) => ({ ...x, events: x.events.map((e) => (isOver(e, now) ? { ...e, told: true } : e)) }))
  return true
}

/** Every held event as one, so a "Run now" or a catch-up is a single run. The newest text wins when it does not all fit. With `now`, events that are over are left out (they stay held for the owner). */
export function heldPayload(ctx: Ctx, routineId: string, max: number, now?: number): { label: string; text: string; refs: string[] } | undefined {
  const events = holdOf(ctx, routineId)?.events.filter((e) => now === undefined || !isOver(e, now))
  if (!events?.length) return undefined
  return { label: events.at(-1)!.label, text: events.map((e) => e.text).filter(Boolean).join('\n\n').slice(-max), refs: events.map((e) => e.ref) }
}
