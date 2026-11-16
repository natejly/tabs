import { normalizeLayout, type Agent, type Crew, type CrewLayout, type CrewsState } from '@boathouse/protocol'

// Pure rail model + layout edits (unit-tested). Every edit takes a normalized layout and returns a new one; the Sidebar PUTs it.

type A = Pick<Agent, 'id' | 'isMain'> & { hidden?: boolean; archived?: boolean; lastActiveAt?: number; createdAt?: number; status?: string; markedUnread?: boolean }
export interface CrewTile { crew: Crew; /** Every member (the tile's avatar grid). A member also keeps its own row. */ memberIds: string[] }
export interface RailModel { pinned: string[]; crews: CrewTile[]; recent: string[]; bench: { id: string; archived: boolean }[] }
export const BENCH_DAYS = 30
const DAY = 86_400_000

/**
 * What the rail shows, in order: Pinned, Crews (room tiles), Recent, Bench. The main Bot is the mark, never listed.
 * A crew is only a room: its members stay listed as Bots like any other. A Bot is Recent when used or created within BENCH_DAYS, or open, waiting or unread; otherwise (and always when archived) they sit on the Bench.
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
    return crew ? [{ crew, memberIds: crew.memberIds.filter((m) => known.has(m)) }] : []
  })
  const last = (a: A) => Math.max(a.lastActiveAt ?? 0, a.createdAt ?? 0)
  const loose = [...bots.values()].filter((a) => !pin.has(a.id))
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

const without = (l: string[], id: string) => l.filter((x) => x !== id)
const clone = (l: CrewLayout): CrewLayout => ({ order: [...l.order], pins: [...l.pins] })
const insert = (list: string[], id: string, at: string, zone: 'before' | 'after') => {
  const i = list.indexOf(at)
  list.splice(i < 0 ? list.length : zone === 'before' ? i : i + 1, 0, id)
}
/** Take `id` out of the order (pins are separate). */
const lift = (l: CrewLayout, id: string) => { l.order = without(l.order, id) }

export const pin = (l: CrewLayout, id: string): CrewLayout => ({ ...l, pins: l.pins.includes(id) ? l.pins : [...l.pins, id] })
export const unpin = (l: CrewLayout, id: string): CrewLayout => ({ ...l, pins: without(l.pins, id) })

export type Zone = 'before' | 'after' | 'into'
/** Drop zone on an expanded-sidebar row: top/bottom half reorders; a Bot dropped on a crew row is added to that crew. */
export const rowZone = (crews: readonly string[], drag: string, target: string, frac: number): Zone =>
  crews.includes(target) && !crews.includes(drag) ? 'into' : frac < 0.5 ? 'before' : 'after'

export type DropTarget = { id: string; zone: Zone } | { pin: true }
export type DropResult = { layout: CrewLayout } | { createWith: [string, string] } | { addToCrew: [crew: string, bot: string] } | null

/** Where a drag landed: reorder, pin/unpin, a Bot onto a crew (joins it; the Bot keeps its own row), or "drop a Bot on a Bot" (new crew). */
export function dropOn(l: CrewLayout, drag: string, t: DropTarget, crews: readonly string[]): DropResult {
  const isCrew = (id: string) => crews.includes(id)
  const n = clone(l)
  if ('pin' in t) return isCrew(drag) || l.pins.includes(drag) ? null : { layout: pin(l, drag) }
  if (t.id === drag) return null
  const zone = t.zone
  if (isCrew(drag)) {
    if (zone === 'into' || l.pins.includes(t.id)) return null
    if (!n.order.includes(t.id)) return null
    n.order = without(n.order, drag)
    insert(n.order, drag, t.id, zone)
    return { layout: n }
  }
  if (isCrew(t.id) && zone === 'into') return { addToCrew: [t.id, drag] }
  if (l.pins.includes(t.id)) {
    n.pins = without(n.pins, drag)
    insert(n.pins, drag, t.id, zone === 'after' ? 'after' : 'before')
    return { layout: n }
  }
  if (zone === 'into') return { createWith: [t.id, drag] }
  n.pins = without(n.pins, drag)
  lift(n, drag)
  insert(n.order, drag, t.id, zone === 'after' ? 'after' : 'before')
  return { layout: n }
}

/** Alt+↑/↓: swap with the neighbour in the pins or in the rail order. */
export function nudge(l: CrewLayout, id: string, delta: -1 | 1, list: 'pins' | 'rail'): CrewLayout {
  const n = clone(l)
  const arr = list === 'pins' ? n.pins : n.order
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
