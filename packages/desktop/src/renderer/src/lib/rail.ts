import { normalizeLayout, type Agent, type Crew, type CrewLayout, type CrewsState } from '@boathouse/protocol'

// Pure rail model + layout edits (unit-tested). Every edit takes a normalized layout and returns a new one; the Sidebar PUTs it.

type A = Pick<Agent, 'id' | 'homeCrewId' | 'isMain'> & { hidden?: boolean; archived?: boolean; lastActiveAt?: number; createdAt?: number; status?: string; markedUnread?: boolean }
export interface CrewTile { crew: Crew; /** Bots whose folder this is. */ homeMembers: string[]; /** Every member (the tile's avatar grid). */ memberIds: string[] }
export interface RailModel { pinned: string[]; crews: CrewTile[]; recent: string[]; bench: { id: string; archived: boolean }[] }
export const BENCH_DAYS = 30
const DAY = 86_400_000

/**
 * What the rail shows, in order: Pinned, Crews (folder tiles), Recent, Bench. The main Bot is the mark, never listed.
 * Ungrouped Bots are Recent when used or created within BENCH_DAYS, or open, waiting or unread; otherwise (and always when archived) they sit on the Bench.
 * Recent keeps the owner's manual order; Bots not in it follow, most recently used first. Hidden Bots stay out unless open.
 */
export function railModel(agents: A[], st: CrewsState, opts: { keep?: string | null; now: number; unread?: ReadonlySet<string> }): RailModel {
  const { keep, now } = opts
  const lay = normalizeLayout(st.layout, agents, st.crews.map((s) => s.id))
  const bots = new Map(agents.filter((a) => !a.isMain).map((a) => [a.id, a]))
  const pinned = lay.pins.filter((id) => bots.has(id) && (!bots.get(id)!.archived || id === keep))
  const pin = new Set(pinned)
  const known = new Set(agents.map((a) => a.id))
  const crews = lay.order.flatMap((id): CrewTile[] => {
    const crew = st.crews.find((s) => s.id === id)
    return crew ? [{ crew, homeMembers: (lay.members[id] ?? []).filter((m) => bots.has(m)), memberIds: crew.memberIds.filter((m) => known.has(m)) }] : []
  })
  const last = (a: A) => Math.max(a.lastActiveAt ?? 0, a.createdAt ?? 0)
  const loose = [...bots.values()].filter((a) => !pin.has(a.id) && !(a.homeCrewId && st.crews.some((s) => s.id === a.homeCrewId)))
  const recent: A[] = []
  const bench: A[] = []
  for (const a of loose) {
    if (a.archived) bench.push(a)
    else if (a.hidden && a.id !== keep) continue
    else if (a.id === keep || a.status === 'waiting' || a.markedUnread || opts.unread?.has(a.id) || now - last(a) <= BENCH_DAYS * DAY) recent.push(a)
    else bench.push(a)
  }
  const manual = new Map(st.layout.order.map((id, i) => [id, i]))
  recent.sort((x, y) => {
    const mx = manual.get(x.id), my = manual.get(y.id)
    if (mx !== undefined && my !== undefined) return mx - my
    if (mx !== undefined) return -1
    if (my !== undefined) return 1
    return last(y) - last(x)
  })
  bench.sort((x, y) => Number(!!x.archived) - Number(!!y.archived) || last(y) - last(x))
  return { pinned, crews, recent: recent.map((a) => a.id), bench: bench.map((a) => ({ id: a.id, archived: !!a.archived })) }
}

/** Bots the rail doesn't list: hidden (except the open one), plus archived when there's no Bench (`withArchived`). Hidden first. */
export function unlistedBots<T extends A>(bots: T[], keep: string | null | undefined, withArchived: boolean): T[] {
  return bots.filter((a) => a.archived ? withArchived : a.hidden && a.id !== keep).sort((x, y) => Number(!!x.archived) - Number(!!y.archived))
}

/** Plain mode hides crews: with none in the rail, a member's homeCrewId matches nothing and it lists as an ordinary Bot (a member must not vanish). */
export const crewsForRail = (st: CrewsState, devMode: boolean): CrewsState => (devMode ? st : { ...st, crews: [] })

export interface RailSection { crew: Crew | null; ids: string[] }
/**
 * Expanded rail: one section per crew in layout order (its home members), then Unassigned (null crew) with the rest of Pinned + Recent.
 * Archived Bots never show; hidden ones only when open (`keep`). Bench stays off the list.
 */
export function railSections(m: RailModel, agents: A[], keep?: string | null): RailSection[] {
  const bots = new Map(agents.map((a) => [a.id, a]))
  const shown = (id: string) => { const a = bots.get(id); return !!a && !a.archived && (!a.hidden || id === keep) }
  const secs = m.crews.map((t): RailSection => ({ crew: t.crew, ids: t.homeMembers.filter(shown) }))
  const placed = new Set(secs.flatMap((s) => s.ids))
  const rest = [...m.pinned, ...m.recent].filter((id) => shown(id) && !placed.has(id))
  return rest.length ? [...secs, { crew: null, ids: rest }] : secs
}

/** Expanded sidebar: each crew stays one grouped row (never split into member rows); only ungrouped Bots get their own rows. */
export function wideRail(secs: RailSection[]): { crews: NonNullable<RailSection['crew']>[]; chats: string[] } {
  return { crews: secs.flatMap((s) => (s.crew ? [s.crew] : [])), chats: secs.flatMap((s) => (s.crew ? [] : s.ids)) }
}

const without = (l: string[], id: string) => l.filter((x) => x !== id)
const clone = (l: CrewLayout): CrewLayout => ({ order: [...l.order], pins: [...l.pins], members: Object.fromEntries(Object.entries(l.members).map(([k, v]) => [k, [...v]])) })
const insert = (list: string[], id: string, at: string, zone: 'before' | 'after') => {
  const i = list.indexOf(at)
  list.splice(i < 0 ? list.length : zone === 'before' ? i : i + 1, 0, id)
}
/** Take `id` out of the order and every section (pins are separate). */
function lift(l: CrewLayout, id: string) {
  l.order = without(l.order, id)
  for (const k of Object.keys(l.members)) l.members[k] = without(l.members[k]!, id)
}
/** The list that currently holds `id` besides pins. */
const home = (l: CrewLayout, id: string): string[] | undefined => l.order.includes(id) ? l.order : Object.values(l.members).find((m) => m.includes(id))

export const pin = (l: CrewLayout, id: string): CrewLayout => ({ ...l, pins: l.pins.includes(id) ? l.pins : [...l.pins, id] })
export const unpin = (l: CrewLayout, id: string): CrewLayout => ({ ...l, pins: without(l.pins, id) })

export function moveToCrew(l: CrewLayout, id: string, sid: string): CrewLayout {
  const n = clone(l)
  lift(n, id)
  n.members[sid] = [...(n.members[sid] ?? []), id]
  return n
}
/** Back to the rail, right after its section. */
export function removeFromCrew(l: CrewLayout, id: string): CrewLayout {
  const sid = Object.keys(l.members).find((k) => l.members[k]!.includes(id))
  if (!sid) return l
  const n = clone(l)
  lift(n, id)
  insert(n.order, id, sid, 'after')
  return n
}

export type Zone = 'before' | 'after' | 'into'
/** Drop zone on an expanded-sidebar row: top/bottom half reorders; a Bot dropped on a crew row joins that crew. */
export const rowZone = (l: CrewLayout, drag: string, target: string, frac: number): Zone =>
  target in l.members && !(drag in l.members) ? 'into' : frac < 0.5 ? 'before' : 'after'

export type DropTarget = { id: string; zone: Zone } | { pin: true }
export type DropResult = { layout: CrewLayout } | { createWith: [string, string] } | null

/** Where a drag landed: reorder, move into/out of a section, pin/unpin, or "drop a Bot on a Bot" (new section). */
export function dropOn(l: CrewLayout, drag: string, t: DropTarget): DropResult {
  const isSection = (id: string) => id in l.members
  const n = clone(l)
  if ('pin' in t) return isSection(drag) || l.pins.includes(drag) ? null : { layout: pin(l, drag) }
  if (t.id === drag) return null
  const zone = t.zone
  if (isSection(drag)) {
    if (zone === 'into' || l.pins.includes(t.id)) return null
    const anchor = isSection(t.id) || n.order.includes(t.id) ? t.id : Object.keys(n.members).find((k) => n.members[k]!.includes(t.id))
    if (!anchor) return null
    n.order = without(n.order, drag)
    insert(n.order, drag, anchor, zone)
    return { layout: n }
  }
  if (l.pins.includes(t.id)) {
    n.pins = without(n.pins, drag)
    insert(n.pins, drag, t.id, zone === 'after' ? 'after' : 'before')
    return { layout: n }
  }
  n.pins = without(n.pins, drag)
  if (isSection(t.id) && zone === 'into') {
    lift(n, drag)
    n.members[t.id] = [...n.members[t.id]!, drag]
    return { layout: n }
  }
  const sid = Object.keys(n.members).find((k) => n.members[k]!.includes(t.id))
  if (zone === 'into' && !sid && !isSection(t.id)) return { createWith: [t.id, drag] }
  lift(n, drag)
  if (sid) insert(n.members[sid]!, drag, t.id, zone === 'after' ? 'after' : 'before')
  else insert(n.order, drag, t.id, zone === 'after' ? 'after' : 'before')
  return { layout: n }
}

/** Alt+↑/↓: swap with the neighbour inside the list the item sits in (`list`: 'pins' or where it is shown). */
export function nudge(l: CrewLayout, id: string, delta: -1 | 1, list: 'pins' | 'rail'): CrewLayout {
  const n = clone(l)
  const arr = list === 'pins' ? n.pins : home(n, id)
  const i = arr?.indexOf(id) ?? -1
  const j = i + delta
  if (!arr || i < 0 || j < 0 || j >= arr.length) return l
  ;[arr[i], arr[j]] = [arr[j]!, arr[i]!]
  return n
}

/** The character mood a rail Bot shows; mood is the status, so tiles carry no dot. Names are the app's AvatarMood. */
export type RailMood = 'idle' | 'thinking' | 'working' | 'approval' | 'error' | 'sleeping'
export function railMood(a: { status?: string; archived?: boolean; hidden?: boolean }, failed: boolean): RailMood {
  if (failed) return 'error'
  if (a.status === 'waiting') return 'approval'
  if (a.status === 'working') return 'working'
  if (a.status === 'thinking') return 'thinking'
  return a.archived || a.hidden ? 'sleeping' : 'idle'
}

/** The tile's count bubble: pending approvals when there are any (a waiting Bot counts at least 1), else a plain dot for unread. The app has no unread count. */
export function railBubble(a: { status?: string }, pending: number | undefined, unread: boolean): { n: number } | 'dot' | null {
  const n = Math.max(pending ?? 0, a.status === 'waiting' ? 1 : 0)
  return n > 0 ? { n } : unread ? 'dot' : null
}
