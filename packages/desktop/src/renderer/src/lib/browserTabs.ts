import type { BrowserStep } from '@boathouse/protocol'
import { PINNED_PANELS, type StageItem } from './stage'
import { sanitizeGroup, type SplitGroup } from './splitGrid'

/**
 * The Browser segment's tab strip: pure helpers (the UI is components/BrowserStrip.tsx). Only web pages are tabs, never chats or files:
 * `web` (yours), `botweb` (a page a Bot opened) and `browser` (a Bot's browser as one followed page).
 */
export const isPage = (i: Pick<StageItem, 'kind'>): boolean => i.kind === 'web' || i.kind === 'botweb' || i.kind === 'browser'
/** A tab in the rail: a page, a file, a canvas or a session log, or a panel (Details, Library, Computer, Sessions, Context, Meetings). Nothing is pinned, so every panel is a closable tab; `PINNED_PANELS` is the (empty) list of panels that would get an icon slot instead. */
export const isTab = (i: Pick<StageItem, 'kind' | 'ref'>): boolean => isPage(i) || i.kind === 'newtab' || i.kind === 'subagent' || i.kind === 'file' || i.kind === 'canvas' || i.kind === 'viewer' || i.kind === 'code' || i.kind === 'codeview' || i.kind === 'terminal' || i.kind === 'computer' || i.kind === 'preview' || i.kind === 'dlview' || i.kind === 'downloads' || i.kind === 'history' || (i.kind === 'pane' && !(PINNED_PANELS as readonly string[]).includes(i.ref))
/** What the Stage shows for the open chat: only what belongs to the Bot (a crew: its members). Your own web pages belong to the Bot they were opened in (the item's `botId`); the tab menu's Move to changes that. */
export const visibleFor = (i: Pick<StageItem, 'kind' | 'botId'>, bots: ReadonlySet<string>): boolean => bots.has(i.botId)

type Store = Pick<Storage, 'getItem' | 'setItem'>
const ORDER = 'boathouse.browser.order', ACTIVE = 'boathouse.browser.active', SPLITS = 'boathouse.browser.splits', LAYOUTS = 'boathouse.browser.layouts'
const read = <T,>(k: string, d: T, st?: Store): T => { try { return JSON.parse((st ?? localStorage).getItem(k) ?? 'null') ?? d } catch { return d } }
const write = (k: string, v: unknown, st?: Store): void => { try { (st ?? localStorage).setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }

/** Tabs to draw: your pages and the owner's Bot pages. A Bot's followed `browser` item hides while that Bot has page tabs of its own (the strip lights the one it acted on), unless it was handed over. */
export function stripTabs(items: readonly StageItem[], bots: ReadonlySet<string>, handed: (id: string) => boolean = () => false, /** A pinned site lives in the sidebar, not the strip (while a Bot drives it, it shows in that Bot's group). */ hidden: (i: StageItem) => boolean = () => false): StageItem[] {
  const own = new Set(items.filter((i) => i.kind === 'botweb').map((i) => i.botId))
  return items.filter((i) => isTab(i) && visibleFor(i, bots) && !hidden(i) && !(i.kind === 'browser' && own.has(i.botId) && !handed(i.id)))
}
/** A page of a Bot's own browser (as opposed to yours). */
export const isBotPage = (i: Pick<StageItem, 'kind'>): boolean => i.kind === 'botweb' || i.kind === 'browser'
/** The hover line saying whose browser a page is in; panels, files and the like have none. */
export const ownerLine = (i: Pick<StageItem, 'kind'>, botName?: string): string | undefined => (i.kind === 'web' ? 'In your browser' : isBotPage(i) && botName ? `In ${botName}'s browser` : undefined)
/** Your tabs first, then the chat's Bot pages; each group keeps its order. */
export const groupTabs = <T extends Pick<StageItem, 'kind'>>(tabs: readonly T[], extra: (t: T) => boolean = () => false): T[] => { const theirs = (t: T) => isBotPage(t) || extra(t); return [...tabs.filter((t) => !theirs(t)), ...tabs.filter(theirs)] }
/** The tab to light for `current`: a hidden followed `browser` item lights its Bot's page the Bot last acted on (`acted`), else the first. */
export function lit(current: string | null, items: readonly StageItem[], tabs: readonly StageItem[], acted: (botId: string) => string | undefined): string | null {
  if (!current || tabs.some((t) => t.id === current)) return current
  const it = items.find((i) => i.id === current)
  if (!it || it.kind !== 'browser') return null
  const pages = tabs.filter((t) => t.kind === 'botweb' && t.botId === it.botId)
  return pages.find((t) => t.id === acted(it.botId))?.id ?? pages[0]?.id ?? null
}

let order: string[] | undefined
const orderNow = (): string[] => (order ??= read<string[]>(ORDER, []).filter((x) => typeof x === 'string'))
/** `tabs` in the owner's own order (drag to reorder); tabs never placed keep their open order at the end. */
export function sortByOrder<T extends { id: string }>(tabs: readonly T[], ord: readonly string[] = orderNow()): T[] {
  const at = (id: string) => { const i = ord.indexOf(id); return i < 0 ? Infinity : i }
  return tabs.map((t, i) => ({ t, i })).sort((a, b) => at(a.t.id) - at(b.t.id) || a.i - b.i).map((x) => x.t)
}
/** `ids` (the strip, left to right) with `from` moved to sit before `before`, or last when `before` is null. */
export function moveTab(ids: readonly string[], from: string, before: string | null): string[] {
  const rest = ids.filter((x) => x !== from)
  const at = before === null ? rest.length : rest.indexOf(before)
  return from === before || !ids.includes(from) ? [...ids] : [...rest.slice(0, at < 0 ? rest.length : at), from, ...rest.slice(at < 0 ? rest.length : at)]
}
/** What a tab dropped on the strip does. `over` is the tab it landed on (null: empty strip, or outside it); `after` is the far half of `over`. Inside a split group a drop on its partner swaps sides; a tab dragged out of the group leaves it (unsplit). `vis` is the strip as drawn (a group is one slot, at its first chip). */
export type TabDrop = { order: string[] | null; unsplit: boolean; swap: boolean }
export function planTabDrop(ids: readonly string[], split: readonly string[] | null, from: string, over: string | null, after = false): TabDrop {
  const grouped = !!split?.includes(from), overIn = over !== null && !!split?.includes(over)
  if (grouped && overIn) return { order: null, unsplit: false, swap: over !== from }
  let before: string | null = over
  if (over !== null && after) { // the id after `over` (after its whole group), skipping the dragged tab
    const rest = ids.filter((x) => x !== from)
    const i = overIn ? Math.max(...rest.map((x, k) => (split!.includes(x) ? k : -1))) : rest.indexOf(over)
    before = rest[i + 1] ?? null
  }
  return { order: moveTab(ids, from, before), unsplit: grouped, swap: false }
}
/** Keyboard reorder: move `id` one slot left or right along the strip as drawn. */
export function nudgeTab(ids: readonly string[], split: readonly string[] | null, id: string, dir: 1 | -1): TabDrop | null {
  if (split?.includes(id)) return (id === split[1]) === (dir < 0) ? { order: null, unsplit: false, swap: true } : null // leaving a group is a drag, not a nudge
  const vis = ids.filter((x) => !(split?.includes(x) && x !== ids.find((y) => split.includes(y))))
  const at = vis.indexOf(id), to = at + dir
  if (at < 0 || to < 0 || to >= vis.length) return null
  return { order: moveTab(ids, id, dir < 0 ? vis[to]! : (vis[to + 1] ?? null)), unsplit: false, swap: false }
}
/** Tab menu "Close other tabs" / "Close tabs to the right": the ids to close, in the order the strip draws them (`ids`). */
export function tabsToClose(ids: readonly string[], id: string, which: 'others' | 'right', pinned: ReadonlySet<string> = new Set()): string[] {
  const at = ids.indexOf(id)
  if (at < 0) return []
  return (which === 'right' ? ids.slice(at + 1) : ids.filter((x) => x !== id)).filter((x) => !pinned.has(x)) // a pinned tab survives "close others"
}
/** Multi-select (Chrome): shift-click selects the run from `anchor` to `to` in strip order; cmd/ctrl-click toggles one. */
export function selectRange(ids: readonly string[], anchor: string | null, to: string): Set<string> {
  const a = anchor ? ids.indexOf(anchor) : -1, b = ids.indexOf(to)
  if (b < 0) return new Set()
  return new Set(a < 0 ? [to] : ids.slice(Math.min(a, b), Math.max(a, b) + 1))
}
export function toggleSelect(sel: ReadonlySet<string>, id: string, anchor: string | null): Set<string> {
  const next = new Set(sel.size || !anchor ? sel : [anchor]) // the tab in front counts as selected when the first cmd-click starts a selection
  if (!next.delete(id)) next.add(id)
  return next
}
/** What a tab menu action covers: every selected tab when `id` is one of several selected, else just `id`. In strip order. */
export const menuTargets = (ids: readonly string[], id: string, sel: ReadonlySet<string>): string[] => (sel.size > 1 && sel.has(id) ? ids.filter((x) => sel.has(x)) : [id])
/** The chip a new tab "to the right" of `id` goes after: the order with `fresh` inserted straight after it. */
export const insertAfter = (ids: readonly string[], id: string, fresh: string): string[] => { const at = ids.indexOf(id); return at < 0 ? [...ids, fresh] : [...ids.slice(0, at + 1), fresh, ...ids.slice(at + 1)] }
/** Pinned tabs (Chrome's "Pin tab"): a favicon-only chip kept first in the strip, with no close button; kept across restarts. Separate from "Pin to sidebar" (lib/pinnedSites.ts). */
const PINNED = 'boathouse.browser.pinnedTabs'
let pinnedTabs: Set<string> | undefined
let pinVer = 0
const pinSubs = new Set<() => void>()
const pinNow = (): Set<string> => (pinnedTabs ??= new Set(read<string[]>(PINNED, []).filter((x) => typeof x === 'string')))
export const isPinnedTab = (id: string): boolean => pinNow().has(id)
export function setPinnedTab(id: string, on: boolean): void {
  const next = new Set(pinNow())
  if (on) next.add(id); else next.delete(id)
  pinnedTabs = next; pinVer++
  write(PINNED, [...next].slice(-100))
  pinSubs.forEach((f) => f())
}
export const subscribePinnedTabs = (f: () => void): (() => void) => (pinSubs.add(f), () => void pinSubs.delete(f))
export const pinnedTabsVersion = (): number => pinVer
export const pinnedTabSet = (): ReadonlySet<string> => pinNow()
/** `tabs` with the pinned ones first (each side keeps its order). */
export const pinnedFirst = <T extends { id: string }>(tabs: readonly T[], pinned: ReadonlySet<string>): T[] => [...tabs.filter((t) => pinned.has(t.id)), ...tabs.filter((t) => !pinned.has(t.id))]
const ordSubs = new Set<() => void>()
export function setOrder(ids: readonly string[]): void {
  const keep = orderNow().filter((x) => !ids.includes(x))
  order = [...ids, ...keep].slice(0, 200)
  write(ORDER, order)
  ordSubs.forEach((f) => f())
}
export const subscribeOrder = (f: () => void): (() => void) => (ordSubs.add(f), () => void ordSubs.delete(f))
/** A tab opened from a page link goes after its opener in an order the owner has set by dragging (tabs not in `ord` already follow the Stage's item order). `sameOpener(id)`: that tab was opened from the same opener. */
export function placeAfterOpener(id: string, opener: string, sameOpener: (id: string) => boolean): void {
  const o = orderNow().filter((x) => x !== id)
  let at = o.indexOf(opener)
  if (at < 0) return
  while (o[at + 1] !== undefined && sameOpener(o[at + 1]!)) at++
  setOrder([...o.slice(0, at + 1), id, ...o.slice(at + 1)])
}
/** Tabs that just opened in the background: the strip lights them for a moment so the owner sees where they went. */
const fresh = new Map<string, number>()
export const FRESH_MS = 1400
export const markFresh = (id: string): void => void fresh.set(id, Date.now())
export const isFresh = (id: string): boolean => Date.now() - (fresh.get(id) ?? 0) < FRESH_MS
export const orderSnapshot = (): string[] => orderNow()

/** The item each owner (a Bot or crew) last had in front, so switching Bots and back restores it. */
let act: Record<string, string> | undefined
const actNow = (): Record<string, string> => (act ??= read<Record<string, string>>(ACTIVE, {}))
export function rememberActive(owner: string, id: string): void {
  const a = actNow()
  if (a[owner] === id) return
  a[owner] = id
  const ks = Object.keys(a)
  for (const k of ks.slice(0, Math.max(0, ks.length - 100))) delete a[k]
  write(ACTIVE, a)
}
export const activeOf = (owner: string): string | undefined => actNow()[owner]
/** The split each owner (a Bot or crew) last had (the whole grid), so switching Bots and back restores it. Null clears it. Older saves hold a bare [left, right] pair. */
let spl: Record<string, SplitGroup | [string, string]> | undefined
const splNow = (): Record<string, SplitGroup | [string, string]> => (spl ??= read<Record<string, SplitGroup | [string, string]>>(SPLITS, {}))
const sameGroup = (a: SplitGroup, b: SplitGroup): boolean => a.ids.length === b.ids.length && a.ids.every((x, i) => x === b.ids[i]) && a.cols.join() === b.cols.join()
export function rememberSplit(owner: string, group: SplitGroup | null): void {
  const m = splNow()
  if (!group) { if (!(owner in m)) return; delete m[owner] } else { const was = splitOf(owner); if (was && sameGroup(was, group)) return; m[owner] = { ids: [...group.ids], cols: [...group.cols] } }
  write(SPLITS, m)
}
export const splitOf = (owner: string): SplitGroup | undefined => sanitizeGroup(splNow()[owner], null) ?? undefined
/** The Stage layout each owner last had (shown, full, divider and split shares): a Bot switch brings back that Bot's whole workspace. `rows` is missing in older saves (layoutFor fills it). */
export interface OwnerLayout { shown: boolean; full: boolean; ratio: number; half: number; rows: [number, number] }
let lay: Record<string, OwnerLayout> | undefined
const layNow = (): Record<string, OwnerLayout> => (lay ??= read<Record<string, OwnerLayout>>(LAYOUTS, {}))
export function rememberLayout(owner: string, l: OwnerLayout): void {
  const m = layNow(), was = m[owner]
  if (was && was.shown === l.shown && was.full === l.full && was.ratio === l.ratio && was.half === l.half && was.rows?.[0] === l.rows[0] && was.rows?.[1] === l.rows[1]) return
  delete m[owner]; m[owner] = { shown: l.shown, full: l.full, ratio: l.ratio, half: l.half, rows: [l.rows[0], l.rows[1]] } // re-insert: newest last, so the cap drops the oldest
  const ks = Object.keys(m)
  for (const k of ks.slice(0, Math.max(0, ks.length - 100))) delete m[k]
  write(LAYOUTS, m)
}
export const layoutFor = (owner: string): OwnerLayout | undefined => {
  const l = layNow()[owner]
  if (!(l && typeof l.shown === 'boolean' && typeof l.full === 'boolean' && Number.isFinite(l.ratio) && Number.isFinite(l.half))) return undefined
  const ok = Array.isArray(l.rows) && l.rows.length === 2 && l.rows.every((n) => Number.isFinite(n))
  return { ...l, rows: ok ? l.rows : [0.5, 0.5] }
}
/** What the Stage should have in front for this owner: an item of this Bot already in front (just opened, or picked from a toast), else what they last had, else your page in front, else the first of their pages, else the first item. */
export function pickActive(items: readonly StageItem[], bots: ReadonlySet<string>, current: string | null, owner: string): string | undefined {
  const vis = items.filter((i) => visibleFor(i, bots))
  const cur = vis.find((i) => i.id === current)
  if (cur && cur.kind !== 'web') return cur.id
  return vis.find((i) => i.id === activeOf(owner))?.id ?? cur?.id ?? vis.find(isPage)?.id ?? vis[0]?.id
}
/** Test hook. `reload`: forget the in-memory copies so the next read comes from storage. */
export function resetBrowserTabs(reload = false): void { order = []; act = {}; spl = reload ? undefined : {}; lay = reload ? undefined : {} }

/** The tab `dir` steps from `current` in strip order, wrapping. */
export function stepTab(ids: readonly string[], current: string | null, dir: 1 | -1): string | undefined {
  if (!ids.length) return undefined
  const i = current ? ids.indexOf(current) : -1
  return ids[i < 0 ? (dir > 0 ? 0 : ids.length - 1) : (i + dir + ids.length) % ids.length]
}

export interface StepLine { id: string; text: string; state: BrowserStep['state']; n: number }
/** The Bot's steps as lines for the drawer: runs of the same step fold into one with a count. */
export function foldSteps(steps: readonly BrowserStep[]): StepLine[] {
  const out: StepLine[] = []
  for (const s of steps) {
    const last = out[out.length - 1]
    if (last && last.text === s.text && last.state !== 'error' && s.state !== 'error') { last.n++; last.state = s.state; last.id = s.id } else out.push({ id: s.id, text: s.text, state: s.state, n: 1 })
  }
  return out
}

const NOW: [RegExp, string][] = [[/^Opened /, 'Opening '], [/^Clicked /, 'Clicking '], [/^Pressed /, 'Pressing '], [/^Scrolled /, 'Scrolling '], [/^Took /, 'Taking '], [/^Closed /, 'Closing '], [/^Switched /, 'Switching '], [/^Checked /, 'Checking ']]
const WANT: [RegExp, string][] = [[/^Clicked /, 'click '], [/^Opened /, 'open '], [/^Pressed /, 'press '], [/^Scrolled /, 'scroll '], [/^Typing /, 'type ']]
/** A step ("Clicked Add to cart") as what the Bot is asking to do ("click Add to cart"), for "<Bot> wants to ..."; null for a step that is not an action. */
export function wantsFromStep(text: string): string | null {
  for (const [re, to] of WANT) if (re.test(text)) return text.replace(re, to)
  return null
}
/** A step ("Clicked Add to cart") as what the Bot is doing now ("Clicking Add to cart"), for the caption on the page. */
export function presentTense(text: string): string {
  for (const [re, to] of NOW) if (re.test(text)) return text.replace(re, to)
  return text
}

/** Whether the owner holds this page: its own relay id is in the held list, or a hold with no tab names the tab the Bot last acted on. False while the feed is down (a stale state would leave the Held bar up with a Give back that sends nothing). */
export const isHeldTab = (st: { held?: boolean; heldTabs?: readonly string[]; tabId?: string } | undefined, relayTab: string | undefined, live: boolean): boolean =>
  live && !!st && (relayTab ? !!st.heldTabs?.includes(relayTab) || (!!st.held && st.tabId === relayTab) : !!st.held)
