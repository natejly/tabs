import { EMPTY_LAYOUT, normalizeLayout, type Agent, type Crew, type CrewLayout, type CrewsState } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { uid } from '../../util.js'

const KEY = 'crew.layout'
const LEGACY_KEY = 'sections.layout'
/** The floor fields a new (or migrated) crew starts with: the first member leads, One voice, everyone takes part. */
export const floorDefaults = (memberIds: string[]): Pick<Crew, 'leadId' | 'style' | 'discussRounds' | 'participation'> => ({ leadId: memberIds[0] ?? '', style: 'one-voice', discussRounds: 2, participation: {} })
export const crews = (ctx: Ctx) => ctx.store<Crew>('crews')

/** Crews this Bot is a member of (their shared brief and files reach its 1:1 chat as well as the crew thread). */
export const crewsOf = (ctx: Ctx, agentId: string): Crew[] => crews(ctx).list().filter((c) => c.memberIds.includes(agentId))

/** The crew a transcript scope id names (a crew thread), else undefined. */
export const crewByThread = (ctx: Ctx, id: string | undefined): Crew | undefined => (id ? crews(ctx).get(id) : undefined)

/** The crew a new crew file / "this crew" refers to for this turn: the thread's crew, else the Bot's home crew, else its first. */
export function activeCrew(ctx: Ctx, agent: Agent, threadId?: string): Crew | undefined {
  const t = crewByThread(ctx, threadId)
  if (t) return t
  const mine = crewsOf(ctx, agent.id)
  return mine.find((c) => c.id === agent.homeCrewId) ?? mine[0]
}

export function readLayout(ctx: Ctx): CrewLayout {
  try { return { ...EMPTY_LAYOUT, ...(JSON.parse(kvGet(ctx.db, KEY) ?? kvGet(ctx.db, LEGACY_KEY) ?? '{}') as Partial<CrewLayout>) } } catch { return EMPTY_LAYOUT }
}
export const writeLayout = (ctx: Ctx, l: CrewLayout): void => kvSet(ctx.db, KEY, JSON.stringify(l))

/** A new crew with these members (they move into its folder). The crew takes the first member's place in the rail. */
export function createCrew(ctx: Ctx, o: { name?: string; color?: Crew['color']; memberIds?: string[]; instructions?: string }): Crew {
  const members = [...new Set(o.memberIds ?? [])]
  const s: Crew = { id: uid(), name: o.name ?? 'New crew', color: o.color ?? 'blue', collapsed: false, memberIds: members, instructions: o.instructions ?? '', threadSessionId: uid(), createdAt: Date.now(), ...floorDefaults(members) }
  const before = state(ctx).layout
  crews(ctx).put(s)
  for (const m of members) ctx.agents.update(m, { homeCrewId: s.id })
  const first = members.find((m) => before.order.includes(m))
  writeLayout(ctx, { ...before, order: before.order.map((id) => (id === first ? s.id : id)), members: { ...before.members, [s.id]: members } })
  announce(ctx)
  return s
}

export function state(ctx: Ctx): CrewsState {
  const cs = crews(ctx).list()
  return { crews: cs, layout: normalizeLayout(readLayout(ctx), ctx.agents.list(), cs.map((s) => s.id)) }
}
export const announce = (ctx: Ctx): CrewsState => {
  const s = state(ctx)
  ctx.hub.publish('crews', s)
  return s
}
