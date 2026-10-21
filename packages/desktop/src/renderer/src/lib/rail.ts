import { normalizeLayout, type Agent, type Section, type SectionLayout, type SectionsState } from '@grokbot/protocol'

// Pure rail model + layout edits (unit-tested). Every edit takes a normalized layout and returns a new one; the Sidebar PUTs it.

type A = Pick<Agent, 'id' | 'sectionId' | 'isMain'>
export type RailItem = { type: 'agent'; id: string } | { type: 'section'; section: Section; members: string[] }
export interface RailModel { pinned: string[]; items: RailItem[] }

/**
 * What the rail shows: pinned ids first, then the ordered ungrouped Bots/chats and sections (members in their own order).
 * Hidden Bots are left out unless `keep` (the open chat). The main Bot is the mark, never listed.
 */
export function railModel(agents: (A & { hidden?: boolean })[], st: SectionsState, keep?: string | null): RailModel {
  const lay = normalizeLayout(st.layout, agents, st.sections.map((s) => s.id))
  const shown = new Set(agents.filter((a) => !a.isMain && (!a.hidden || a.id === keep)).map((a) => a.id))
  const pinned = lay.pins.filter((id) => shown.has(id))
  const pin = new Set(pinned)
  const open = (id: string) => shown.has(id) && !pin.has(id)
  const items: RailItem[] = lay.order.flatMap((id): RailItem[] => {
    const section = st.sections.find((s) => s.id === id)
    if (section) return [{ type: 'section', section, members: (lay.members[id] ?? []).filter(open) }]
    return open(id) ? [{ type: 'agent', id }] : []
  })
  return { pinned, items }
}

const without = (l: string[], id: string) => l.filter((x) => x !== id)
const clone = (l: SectionLayout): SectionLayout => ({ order: [...l.order], pins: [...l.pins], members: Object.fromEntries(Object.entries(l.members).map(([k, v]) => [k, [...v]])) })
const insert = (list: string[], id: string, at: string, zone: 'before' | 'after') => {
  const i = list.indexOf(at)
  list.splice(i < 0 ? list.length : zone === 'before' ? i : i + 1, 0, id)
}
/** Take `id` out of the order and every section (pins are separate). */
function lift(l: SectionLayout, id: string) {
  l.order = without(l.order, id)
  for (const k of Object.keys(l.members)) l.members[k] = without(l.members[k]!, id)
}
/** The list that currently holds `id` besides pins. */
const home = (l: SectionLayout, id: string): string[] | undefined => l.order.includes(id) ? l.order : Object.values(l.members).find((m) => m.includes(id))

export const pin = (l: SectionLayout, id: string): SectionLayout => ({ ...l, pins: l.pins.includes(id) ? l.pins : [...l.pins, id] })
export const unpin = (l: SectionLayout, id: string): SectionLayout => ({ ...l, pins: without(l.pins, id) })

export function moveToSection(l: SectionLayout, id: string, sid: string): SectionLayout {
  const n = clone(l)
  lift(n, id)
  n.members[sid] = [...(n.members[sid] ?? []), id]
  return n
}
/** Back to the rail, right after its section. */
export function removeFromSection(l: SectionLayout, id: string): SectionLayout {
  const sid = Object.keys(l.members).find((k) => l.members[k]!.includes(id))
  if (!sid) return l
  const n = clone(l)
  lift(n, id)
  insert(n.order, id, sid, 'after')
  return n
}

export type Zone = 'before' | 'after' | 'into'
export type DropTarget = { id: string; zone: Zone } | { pin: true }
export type DropResult = { layout: SectionLayout } | { createWith: [string, string] } | null

/** Where a drag landed: reorder, move into/out of a section, pin/unpin, or "drop a Bot on a Bot" (new section). */
export function dropOn(l: SectionLayout, drag: string, t: DropTarget): DropResult {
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
export function nudge(l: SectionLayout, id: string, delta: -1 | 1, list: 'pins' | 'rail'): SectionLayout {
  const n = clone(l)
  const arr = list === 'pins' ? n.pins : home(n, id)
  const i = arr?.indexOf(id) ?? -1
  const j = i + delta
  if (!arr || i < 0 || j < 0 || j >= arr.length) return l
  ;[arr[i], arr[j]] = [arr[j]!, arr[i]!]
  return n
}
