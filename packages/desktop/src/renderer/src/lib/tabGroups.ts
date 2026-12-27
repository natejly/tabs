import { useSyncExternalStore } from 'react'

/**
 * Owner-made tab groups (Chrome-style): a named, coloured, collapsible run of the owner's tabs, kept per Bot (`botId`) in localStorage.
 * Bot-side pages and split pairs are not affected; the strip draws a group where its first member sits (components/BrowserStrip.tsx, GroupBubble.tsx).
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

// Pure edits: each returns the next list (empty groups vanish at commit).
export const withTab = (gs: readonly TabGroup[], gid: string, tabId: string): TabGroup[] => gs.map((g) => (g.id === gid ? { ...g, tabs: g.tabs.includes(tabId) ? g.tabs : [...g.tabs, tabId] } : { ...g, tabs: g.tabs.filter((t) => t !== tabId) }))
export const withoutTab = (gs: readonly TabGroup[], tabId: string): TabGroup[] => gs.map((g) => ({ ...g, tabs: g.tabs.filter((t) => t !== tabId) }))
export const patchGroup = (gs: readonly TabGroup[], gid: string, p: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>): TabGroup[] => gs.map((g) => (g.id === gid ? { ...g, ...p } : g))
/** Drop members that are no longer tabs (closed pages), and groups left empty. */
export const prune = (gs: readonly TabGroup[], live: ReadonlySet<string>): TabGroup[] => gs.map((g) => ({ ...g, tabs: g.tabs.filter((t) => live.has(t)) })).filter((g) => g.tabs.length > 0)
/** The strip order with `tabId` moved to sit right after the last tab of group `g` (so a group stays one run). */
export function placeInGroup(ids: readonly string[], g: Pick<TabGroup, 'tabs'>, tabId: string): string[] {
  const rest = ids.filter((x) => x !== tabId)
  const last = Math.max(...rest.map((x, i) => (g.tabs.includes(x) ? i : -1)))
  return last < 0 ? [...ids] : [...rest.slice(0, last + 1), tabId, ...rest.slice(last + 1)]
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

/** The grid columns of a drawn group (toprail.css): the name chip, then a track per member chip. A track can shrink to icon size but no further, so members never overlap. A collapsed group gives all but the tab in front no width. A split chip (`panes`) shrinks as a loose split does (toprail.css .bs-group). */
export function groupColumns(members: readonly { on: boolean; pinned: boolean; panes: number }[], collapsed: boolean): string {
  const track = (m: (typeof members)[number]): string => (m.panes ? `minmax(calc(94px + 34px * ${m.panes}), 400px)` : collapsed && !m.on ? 'minmax(0px, 0px)' : m.pinned ? '64px' : m.on ? 'minmax(var(--g-front-min), var(--g-front-max))' : 'minmax(var(--g-min), var(--g-max))')
  return ['max-content', ...members.filter((m) => !(collapsed && m.panes && !m.on)).map(track)].join(' ')
}

let seq = 0
/** A new group holding `tabId`; its colour is the first one not yet used by this Bot's groups. Returns the id. */
export function newGroup(botId: string, tabId: string): string {
  const gs = withoutTab(now(), tabId), used = new Set(gs.filter((g) => g.botId === botId).map((g) => g.color))
  const id = `g${Date.now().toString(36)}${seq++}`
  commit([...gs, { id, botId, name: '', color: GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[gs.length % GROUP_COLORS.length]!, collapsed: false, tabs: [tabId] }])
  return id
}
export const addToGroup = (gid: string, tabId: string): void => commit(withTab(now(), gid, tabId))
export const removeFromGroup = (tabId: string): void => { if (groupOf(now(), tabId)) commit(withoutTab(now(), tabId)) }
export const ungroup = (gid: string): void => commit(now().filter((g) => g.id !== gid))
export const editGroup = (gid: string, p: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>): void => commit(patchGroup(now(), gid, p))
/** Called by the strip with the tabs that exist: forgets closed ones. */
export function pruneGroups(live: ReadonlySet<string>): void { const next = prune(now(), live); if (JSON.stringify(next) !== JSON.stringify(now())) commit(next) }
