import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'
import type { Why } from './failures.js'

/**
 * What a routine still owes the owner: the events of runs that have not succeeded yet, the time a plan-limit skip runs again,
 * and the gate script's state. Kept apart from the routine row, which every run rewrites.
 */
export interface Held { ref: string; label: string; text: string; /** A newer event of the same group replaces the older one (it covers it). */ group?: string; gateState?: string; /** Not worth starting by itself after this time (a meeting that has begun). */ until?: number; /** The card that stands for it. None while it is on its way (an older version saved none: `closeStaleRuns` adds it). */ why?: Why; /** A run of it may already have sent or changed something. */ acted?: boolean; /** It stands for more than is kept here, which only its card tells of (`barred` in triggers.ts): how much, in words. Only a button of that card takes it. */ more?: string }
export interface Hold { id: string; agentId: string; events: Held[]; resumeAt?: number; /** The run at `resumeAt` is owed even with no event for it: the owner asked for it. */ bare?: boolean; gateState?: string }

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

/** Only these run by themselves at a plan reset. Any other card leaves it to the owner. */
export const promised = (e: Held): boolean => !e.why || e.why === 'plan'

/** At most HELD_MAX of each kind: events that wait for the owner never push out ones that still run, or the other way round. One that stands for `more` pushes out none, and stays. */
const fit = (events: Held[]): Held[] => {
  const keep = new Set([true, false].flatMap((k) => events.filter((e) => !e.more && promised(e) === k).slice(-HELD_MAX)))
  return events.filter((e) => e.more || keep.has(e))
}

/** Keep an event until a run of it succeeds. The same event again (or a newer one of its group) takes the older one's place. */
export function keepEvent(ctx: Ctx, routineId: string, agentId: string, e: Omit<Held, 'ref'> & { ref?: string }): string {
  const held: Held = { ...e, ref: e.ref ?? uid() }
  edit(ctx, routineId, agentId, (h) => ({ ...h, events: fit([...h.events.filter((x) => (held.group ? x.group !== held.group : x.label !== held.label || x.text !== held.text)), held]) }))
  return held.ref
}

/** From now on this card stands for these events; without `why` they are on their way again. */
export function putOnCard(ctx: Ctx, routineId: string, refs: string[] | undefined, why?: Why, acted?: boolean): void {
  const h = holdOf(ctx, routineId)
  if (h?.events.some((e) => refs?.includes(e.ref))) edit(ctx, routineId, h.agentId, (x) => ({ ...x, events: x.events.map((e) => (refs!.includes(e.ref) ? { ...e, why, ...(acted ? { acted } : {}) } : e)) }))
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

export const setResume = (ctx: Ctx, routineId: string, agentId: string, at: number | undefined, bare = false): void => edit(ctx, routineId, agentId, ({ bare: _b, ...h }) => ({ ...h, resumeAt: at, ...(at !== undefined && bare ? { bare } : {}) }))
export const setGateState = (ctx: Ctx, routineId: string, agentId: string, state: string): void => edit(ctx, routineId, agentId, (h) => ({ ...h, gateState: state }))

/** Too late for this event to start anything by itself. */
export const isOver = (e: Held, now: number): boolean => e.until !== undefined && e.until <= now

/** Every held event (that `pick` takes) in as few runs as they fit in, oldest first. A run gets whole events and names only those: what it was not told about is not done with. */
export function heldPayloads(ctx: Ctx, routineId: string, max: number, pick: (e: Held) => boolean = () => true): { label: string; text: string; refs: string[] }[] {
  const out: { label: string; text: string; refs: string[] }[] = []
  for (const e of holdOf(ctx, routineId)?.events.filter(pick) ?? []) {
    const last = out.at(-1), text = [last?.text, e.text].filter(Boolean).join('\n\n')
    if (last && text.length <= max) Object.assign(last, { label: e.label, text, refs: [...last.refs, e.ref] })
    else out.push({ label: e.label, text: e.text.slice(0, max), refs: [e.ref] })
  }
  return out
}
/** What the next run of the held events covers. */
export const heldPayload = (...a: Parameters<typeof heldPayloads>): ReturnType<typeof heldPayloads>[number] | undefined => heldPayloads(...a)[0]
