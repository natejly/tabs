import { useSyncExternalStore } from 'react'

/**
 * Owner-made tab groups (Chrome-style): a named, coloured, collapsible run of the owner's tabs, kept per Bot (`botId`) in localStorage.
 * Bot-side pages and split pairs are not affected; the strip draws a group where its first member sits (components/BrowserStrip.tsx, GroupBubble.tsx).
 * A group holds any of the owner's top tabs (pages, chats, coding sessions, panels). The storage key says "browser" from when the strip held web pages only; it stays, so groups made before survive.
 */
export const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'] as const
export type GroupColor = (typeof GROUP_COLORS)[number]
export interface TabGroup { id: string; botId: string; name: string; color: GroupColor; collapsed: boolean; tabs: string[] }

type Store = Pick<Storage, 'getItem' | 'setItem'>
const KEY = 'boathouse.browser.groups'
const isGroup = (g: unknown): g is TabGroup => { const x = g as TabGroup; return !!x && typeof x.id === 'string' && typeof x.botId === 'string' && typeof x.name === 'string' && GROUP_COLORS.includes(x.color) && typeof x.collapsed === 'boolean' && Array.isArray(x.tabs) && x.tabs.every((t) => typeof t === 'string') }
const load = (st?: Store): TabGroup[] => { try { const v = JSON.parse((st ?? localStorage).getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter(isGroup) : [] } catch { return [] } }

let groups: TabGroup[] | undefined
const subs = new Set<() => void>()
const now = (): TabGroup[] => (groups ??= load())
const commit = (next: TabGroup[]): void => {
  groups = next.filter((g) => g.tabs.length > 0).slice(0, 100)
  try { localStorage.setItem(KEY, JSON.stringify(groups)) } catch { /* private mode */ }
  subs.forEach((f) => f())
}
export const tabGroups = (): TabGroup[] => now()
export const useTabGroups = (): TabGroup[] => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), now)
export const groupOf = (gs: readonly TabGroup[], tabId: string): TabGroup | undefined => gs.find((g) => g.tabs.includes(tabId))
/** Test hook: forget the in-memory copy (and, unless `reload`, the saved one). */
export function resetTabGroups(reload = false): void { groups = reload ? undefined : []; subs.forEach((f) => f()) }

/** One tab, or several (a multi-selection). */
export type TabIds = string | readonly string[]
const list = (t: TabIds): readonly string[] => (typeof t === 'string' ? [t] : [...new Set(t)])

// Pure edits: each returns the next list (empty groups vanish at commit).
export const withTab = (gs: readonly TabGroup[], gid: string, tabs: TabIds): TabGroup[] => { const ids = list(tabs); return gs.map((g) => (g.id === gid ? { ...g, tabs: [...g.tabs, ...ids.filter((t) => !g.tabs.includes(t))] } : { ...g, tabs: g.tabs.filter((t) => !ids.includes(t)) })) }
export const withoutTab = (gs: readonly TabGroup[], tabs: TabIds): TabGroup[] => { const ids = list(tabs); return gs.map((g) => ({ ...g, tabs: g.tabs.filter((t) => !ids.includes(t)) })) }
export const patchGroup = (gs: readonly TabGroup[], gid: string, p: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>): TabGroup[] => gs.map((g) => (g.id === gid ? { ...g, ...p } : g))
/** Drop members that are no longer tabs (closed pages), and groups left empty. */
export const prune = (gs: readonly TabGroup[], live: ReadonlySet<string>): TabGroup[] => gs.map((g) => ({ ...g, tabs: g.tabs.filter((t) => live.has(t)) })).filter((g) => g.tabs.length > 0)
/** The strip order with `tabs` moved to sit right after the last tab of group `g`, in the order given (so a group stays one run). */
export function placeInGroup(ids: readonly string[], g: Pick<TabGroup, 'tabs'>, tabs: TabIds): string[] {
  const join = list(tabs), rest = ids.filter((x) => !join.includes(x))
  const last = Math.max(...rest.map((x, i) => (g.tabs.includes(x) ? i : -1)))
  return last < 0 ? [...ids] : [...rest.slice(0, last + 1), ...join, ...rest.slice(last + 1)]
}

/** The strip order with `tabId` moved to sit right before the first tab of group `g` (a tab dropped on the group's chip). */
export function placeBeforeGroup(ids: readonly string[], g: Pick<TabGroup, 'tabs'>, tabId: string): string[] {
  const rest = ids.filter((x) => x !== tabId), at = rest.findIndex((x) => g.tabs.includes(x))
  return at < 0 ? [...ids] : [...rest.slice(0, at), tabId, ...rest.slice(at)]
}
/** The group a tab dropped on `over` joins: that tab's own group, except past the group's last tab (its trailing edge), which leaves the group. */
export function dropGroup(gs: readonly TabGroup[], ids: readonly string[], over: string, after: boolean): TabGroup | undefined {
  const g = groupOf(gs, over)
  return g && after && ids.filter((x) => g.tabs.includes(x)).at(-1) === over ? undefined : g
}

/** The strip order with `members` pulled into one run where the first of them sits (a group made from tabs that were apart). */
export function gather(ids: readonly string[], members: readonly string[]): string[] {
  const at = ids.findIndex((x) => members.includes(x)), rest = ids.filter((x) => !members.includes(x))
  return at < 0 ? [...ids] : [...rest.slice(0, at), ...ids.filter((x) => members.includes(x)), ...rest.slice(at)]
}
/** The strip order as it is drawn: every group one run, where its first tab sits. A tab taken out of the middle of a group then comes after that group, not inside its run. */
export const runs = (ids: readonly string[], gs: readonly TabGroup[]): string[] => gs.reduce((o, g) => gather(o, g.tabs), [...ids])
/**
 * The strip order with the whole of group `g` moved to sit before the tab `before` (null: last). `split`: the split on show, drawn whole where its first tab sits, so that tab stays its first.
 * With that tab in the group, the split's loose tabs go along. A tab of another group (`gs`) in it stays with that group, or the group would be pulled after it.
 * `theirs`: a Bot's tabs, drawn apart from yours. They stay in their order, also one that is still in a group.
 */
export function moveGroup(ids: readonly string[], g: Pick<TabGroup, 'tabs'>, before: string | null, split: readonly string[] | null = null, gs: readonly TabGroup[] = [], theirs: ReadonlySet<string> = new Set()): string[] {
  if (ids.some((x) => theirs.has(x))) return [...moveGroup(ids.filter((x) => !theirs.has(x)), g, before, theirs.has(ids.find((x) => split?.includes(x)) ?? '') ? null : split, gs), ...ids.filter((x) => theirs.has(x))]
  const lead = ids.find((x) => split?.includes(x)), own = !!lead && g.tabs.includes(lead)
  const led = (o: string[]): string[] => {
    const early = lead ? o.slice(0, o.indexOf(lead)).filter((x) => split!.includes(x)) : [], kept = o.filter((x) => !early.includes(x)), i = kept.indexOf(lead!) + 1
    return early.length ? [...kept.slice(0, i), ...early, ...kept.slice(i)] : o
  }
  const base = led(runs(ids, gs)), goes = (x: string): boolean => g.tabs.includes(x) || (own && !!split?.includes(x) && !groupOf(gs, x))
  const run = base.filter(goes), rest = base.filter((x) => !goes(x)), at = before === null ? -1 : rest.indexOf(before)
  return led(at < 0 ? [...rest, ...run] : [...rest.slice(0, at), ...run, ...rest.slice(at)])
}
/**
 * Which way the two ends of group `g`'s band slide while the tab `from` is dragged to `slot` (lib/stripMotion.ts dropSlot), by that tab's width: -1 left, 1 right. The name sits at the left end.
 * `joins`: it would land in `g`. The slot then opens inside the band, and outside it for a tab that stays out, so the two never look alike.
 */
export function bandShift(ids: readonly string[], g: Pick<TabGroup, 'tabs'>, from: string, slot: number, joins: boolean): { left: number; right: number } {
  const i = ids.indexOf(from), first = ids.filter((x) => x !== from).findIndex((x) => g.tabs.includes(x)), at = first < 0 ? i - 0.5 : first // its only tab: the group is where that tab was
  const was = g.tabs.includes(from), side = (inside: boolean, n: number) => (inside ? 0 : n <= at ? -1 : 1), a = side(was, i), b = side(joins, slot)
  return { left: +(b < 0) - +(a < 0), right: +(a > 0) - +(b > 0) }
}
/**
 * What the strip draws side by side: a loose tab, a split or a whole group. `first`: the first of its tabs in strip order, for a group even one drawn in a split elsewhere (the group sits where that tab is).
 * `split`: the split on show is drawn in it. `bare`: a group that split holds the leading tabs of (isBare); it can only come after the split.
 */
export interface StripUnit { left: number; right: number; first: string; pinned: boolean; split?: boolean; bare?: boolean }
/** Whether a group is `bare`. `lead`: its first tab in strip order. Pinned tabs come first in the strip, so with `lead` pinned and drawn in a split elsewhere, a group left with loose tabs only cannot get in front of that split either. */
export const isBare = (lead: string, drawn: readonly string[], pinned: (id: string) => boolean): boolean => !drawn.some((x) => pinned(x) === pinned(lead))
/**
 * Where a dragged group (`units[own]`) lands with the pointer at `x`: beside the unit under it, on the half the pointer is over, so never inside another group. Null: where it already is.
 * `before`: the tab it goes before (null: last); `line`: the middle of the gap it lands in. Pinned tabs stay first: a group with a pinned tab moves among them, any other lands after them.
 */
export function groupSlot(units: readonly StripUnit[], own: number, x: number): { before: string | null; line: number } | null {
  const me = units[own], rest = units.filter((u) => u !== me)
  if (!me || !rest.length) return null
  const pins = rest.filter((u) => u.pinned).length, hit = rest.findIndex((u) => x < (u.left + u.right) / 2), i = hit < 0 ? rest.length : hit
  const bare = me.split ? rest.findIndex((u) => u.bare) : -1, lo = me.bare ? rest.findIndex((u) => u.split) + 1 : 0, hi = bare < 0 ? rest.length : bare
  const at = Math.min(Math.max(me.pinned ? Math.min(i, pins) : Math.max(i, pins), lo), hi), a = rest[at - 1], b = rest[at]
  if (at === own) return null
  return { before: b?.first ?? null, line: a && b ? (a.right + b.left) / 2 : b ? b.left : a!.right }
}

/** The grid columns of a drawn group (toprail.css): the name chip, then a track per member chip. A track can shrink to icon size but no further, so members never overlap. A collapsed group gives all but the tab in front no width. A split chip (`panes`) shrinks as a loose split does (toprail.css .bs-group). */
export function groupColumns(members: readonly { on: boolean; pinned: boolean; panes: number }[], collapsed: boolean): string {
  const track = (m: (typeof members)[number]): string => (m.panes ? `minmax(calc(94px + 34px * ${m.panes}), 400px)` : collapsed && !m.on ? 'minmax(0px, 0px)' : m.pinned ? '64px' : m.on ? 'minmax(var(--g-front-min), var(--g-front-max))' : 'minmax(var(--g-min), var(--g-max))')
  return ['max-content', ...members.filter((m) => !(collapsed && m.panes && !m.on)).map(track)].join(' ')
}

let seq = 0
/** A new group holding `tabs`; its colour is the first one not yet used by this Bot's groups. Returns the id. */
export function newGroup(botId: string, tabs: TabIds): string {
  const gs = withoutTab(now(), tabs), used = new Set(gs.filter((g) => g.botId === botId).map((g) => g.color))
  const id = `g${Date.now().toString(36)}${seq++}`
  commit([...gs, { id, botId, name: '', color: GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[gs.length % GROUP_COLORS.length]!, collapsed: false, tabs: [...list(tabs)] }])
  return id
}
export const addToGroup = (gid: string, tabs: TabIds): void => commit(withTab(now(), gid, tabs))
export const removeFromGroup = (tabs: TabIds): void => { if (list(tabs).some((t) => groupOf(now(), t))) commit(withoutTab(now(), tabs)) }
export const ungroup = (gid: string): void => commit(now().filter((g) => g.id !== gid))
export const editGroup = (gid: string, p: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>): void => commit(patchGroup(now(), gid, p))
/** Called by the strip with the tabs that exist: forgets closed ones. */
export function pruneGroups(live: ReadonlySet<string>): void { const next = prune(now(), live); if (JSON.stringify(next) !== JSON.stringify(now())) commit(next) }
