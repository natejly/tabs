import { useSyncExternalStore } from 'react'
import type { PanelItem } from './panel'
import { onWorkspaceChange, scoped } from './workspace'

/**
 * The Stage: what sits beside the chat. One current item (or two, side by side), hidden when nothing is open. Pure model, reducer and a tiny
 * store (the UI is components/Stage.tsx). The chat is never an item: it is always present.
 *
 * - An item is { kind, ref } owned by one Bot (or crew). A browser or pane item's id also includes its Bot, so two Bots can open one address.
 * - `current` is the focused item; `split` is the group [left, right]; the two show at once while `current` is one of them, and the group waits (intact) while another item is in front.
 * - `shown` is false while the owner hides the Stage; the items stay open (the switcher still lists them).
 * - `mru` is the items, most recently viewed first (Ctrl+Tab, and where a close lands).
 */
export interface StageItem {
  id: string
  kind: string
  /** The owning Bot or crew (colour, face, who a hand-over starts from). */
  botId: string
  /** What the item shows, unique within its kind: a canvas/file id, a URL, a panel name. */
  ref: string
  title: string
  /** The tab's tooltip when the title is not enough (a session's engine and repo). */
  hint?: string
  /** Unsaved edits: the default `canClose` asks. An item component sets it with `setDirty`. */
  dirty?: boolean
  /** Viewer payload for canvas, file and viewer items. */
  item?: PanelItem
  /** The tab whose page link opened this one (this session only): it sits right after that tab, and after the tabs opened from it before, as in Chrome. */
  opener?: string
}
/** What a caller passes to open an item. */
export type OpenItem = Omit<StageItem, 'id' | 'dirty'> & { id?: string }

export interface StageState {
  items: StageItem[]
  current: string | null
  split: [string, string] | null
  /** The share of the Stage the left (or, stacked, the top) of a split takes. */
  half: number
  shown: boolean
  /** The Stage's share of the window width while the chat shows beside it. */
  ratio: number
  mru: string[]
  /** Full: the Stage fills the window and the chat opens from the Bot name. Not persisted. */
  full: boolean
  /** Tabs closed this session, newest first (⌘⇧T reopens). Not persisted. */
  closed: StageItem[]
}
export const CLOSED_MAX = 10
/** Kinds ⌘⇧T never brings back: a blank New tab, and the Bot's own browser pages (the Bot opens those). */
const NOT_REOPENED = new Set(['newtab', 'botweb', 'browser'])
export const RATIO_MIN = 0.3
export const RATIO_MAX = 0.75
export const RATIO_DEFAULT = 0.58
export const HALF_MIN = 0.2
export const HALF_MAX = 0.8
export const HALF_DEFAULT = 0.5
export const clampHalf = (h: number): number => Math.min(HALF_MAX, Math.max(HALF_MIN, h))
export const stageInit: StageState = { items: [], current: null, split: null, half: HALF_DEFAULT, shown: false, ratio: RATIO_DEFAULT, mru: [], full: false, closed: [] }

const withBot = new Set(['browser', 'pane'])
/** Tabs that belong to one Bot by nature (its id, its own pages, its screen): they never move. */
export const BOUND = new Set(['browser', 'botweb', 'pane', 'computer'])
export const itemId = (kind: string, ref: string, botId?: string): string => (withBot.has(kind) && botId ? `${kind}:${botId}:${ref}` : `${kind}:${ref}`)

export type StageAction =
  | { t: 'open'; item: OpenItem; beside?: boolean; focus?: boolean }
  | { t: 'replace'; id: string; item: OpenItem }
  | { t: 'focus'; id: string; /** Put it in front without showing a hidden Stage (switching Bots). */ quiet?: boolean }
  | { t: 'close'; id: string }
  | { t: 'show' }
  | { t: 'hide' }
  | { t: 'full'; on?: boolean }
  | { t: 'unsplit' }
  /** Put `id` in a split beside `with` (default: the focused item, else the one viewed before). `side` is where `id` goes; `focus` is the side that keeps focus (default `id`). */
  | { t: 'split'; id: string; with?: string; side?: 'left' | 'right'; focus?: string; /** Do not show a hidden Stage (restoring a Bot's split on a Bot switch). */ quiet?: boolean }
  | { t: 'swap' }
  /** Move a tab to another Bot's tab set (any kind but the ones tied to one Bot: see BOUND). The Bot it leaves keeps its other tabs; a split holding it ends. */
  | { t: 'move'; id: string; botId: string }
  | { t: 'half'; half: number }
  | { t: 'patch'; id: string; patch: Partial<Pick<StageItem, 'title' | 'hint' | 'dirty' | 'item'>> }
  /** ⌘⇧T: reopen the newest closed tab `own` accepts (the current Bot's), in front. */
  | { t: 'reopen'; own: (i: StageItem) => boolean }
  | { t: 'ratio'; ratio: number }
  | { t: 'keep'; keep: (i: StageItem) => boolean }

export const clampRatio = (r: number): number => Math.min(RATIO_MAX, Math.max(RATIO_MIN, r))
const touch = (mru: string[], id: string): string[] => [id, ...mru.filter((x) => x !== id)]
const has = (s: StageState, id: string): boolean => s.items.some((i) => i.id === id)

/** Focus `id`: shown, and most recent. `split` is a group that outlives focus: an id outside it shows alone, full width, and the group waits (shownIds); focusing a member brings it back. */
function show(s: StageState, id: string): StageState {
  if (!has(s, id)) return s
  const mru = touch(s.mru, id)
  if (s.current === id && s.shown && mru[0] === s.mru[0]) return s
  return { ...s, current: id, shown: true, mru }
}

/** `item` joins `items`: at the end, or (a page link's tab) right after its opener and the tabs already opened from it. */
function placeOpened(items: StageItem[], item: StageItem): StageItem[] {
  let at = item.opener ? items.findIndex((i) => i.id === item.opener) : -1
  if (at < 0) return [...items, item]
  while (items[at + 1]?.opener === item.opener) at++
  return [...items.slice(0, at + 1), item, ...items.slice(at + 1)]
}

export function stageReducer(s: StageState, a: StageAction): StageState {
  switch (a.t) {
    case 'open': {
      const id = a.item.id ?? itemId(a.item.kind, a.item.ref, a.item.botId)
      const next: StageState = has(s, id)
        ? { ...s, items: s.items.map((i) => (i.id === id ? { ...i, title: a.item.title || i.title, ...(a.item.item ? { item: a.item.item } : {}) } : i)) }
        : { ...s, items: placeOpened(s.items, { ...a.item, id }) }
      if (a.focus === false) return { ...next, mru: next.mru.includes(id) ? next.mru : [...next.mru, id] } // a background tab is the least recently viewed
      // Beside: two things at most. Only when something else is on show; otherwise it is a plain open.
      if (a.beside && s.shown && s.current && s.current !== id && !s.split?.includes(id)) {
        const cur = s.current // an explicit split: it replaces any other group
        return { ...next, split: [cur, id], current: id, shown: true, mru: touch(s.mru, id) }
      }
      return show(next, id)
    }
    case 'replace': { // a blank page becomes what was picked, in the same place
      const at = s.items.findIndex((i) => i.id === a.id)
      const id = a.item.id ?? itemId(a.item.kind, a.item.ref, a.item.botId)
      if (at < 0) return stageReducer(s, { t: 'open', item: a.item })
      if (id === a.id) return s
      if (has(s, id)) return show(stageReducer(s, { t: 'close', id: a.id }), id)
      const items = [...s.items]; items[at] = { ...a.item, id }
      const swap = (x: string) => (x === a.id ? id : x)
      return show({ ...s, items, current: s.current && swap(s.current), split: s.split && (s.split.map(swap) as [string, string]), mru: s.mru.map(swap) }, id)
    }
    case 'focus': return a.quiet && !s.shown ? (has(s, a.id) && s.current !== a.id ? { ...s, current: a.id, mru: touch(s.mru, a.id) } : s) : show(s, a.id)
    case 'close': {
      if (!has(s, a.id)) return s
      const items = s.items.filter((i) => i.id !== a.id)
      const mru = s.mru.filter((x) => x !== a.id)
      let { current, split, shown } = s
      if (split?.includes(a.id)) { const other = split.find((x) => x !== a.id)!; split = null; if (current === a.id) current = other }
      else if (current === a.id) current = mru.find((x) => items.some((i) => i.id === x)) ?? items.at(-1)?.id ?? null
      if (!current) shown = false
      const gone = s.items.find((i) => i.id === a.id)!
      const closed = NOT_REOPENED.has(gone.kind) ? s.closed : [{ ...gone, dirty: undefined }, ...s.closed.filter((c) => c.id !== a.id)].slice(0, CLOSED_MAX)
      return { ...s, items, mru, current, split, shown, full: shown && s.full, closed }
    }
    case 'show': return s.shown ? s : { ...s, shown: true }
    case 'hide': return s.shown || s.full ? { ...s, shown: false, full: false } : s
    case 'full': { const on = a.on ?? !s.full; return on === s.full ? s : { ...s, full: on, shown: s.shown || on } }
    case 'unsplit': return s.split ? { ...s, split: null } : s
    case 'split': {
      const partner = a.with ?? (s.current !== a.id ? s.current : s.mru.find((x) => x !== a.id && has(s, x))) ?? null
      if (!partner || partner === a.id || !has(s, a.id) || !has(s, partner)) return s
      const split: [string, string] = a.side === 'left' ? [a.id, partner] : [partner, a.id]
      const focus = a.focus && has(s, a.focus) ? a.focus : a.id // a restored group can wait while another tab is in front
      return { ...s, split, current: focus, shown: a.quiet ? s.shown : true, mru: touch(touch(s.mru, partner), focus) }
    }
    case 'move': {
      const it = s.items.find((i) => i.id === a.id)
      if (!it || BOUND.has(it.kind) || it.botId === a.botId) return s
      const items = s.items.map((i) => (i.id === a.id ? { ...i, botId: a.botId } : i))
      const split = s.split?.includes(a.id) ? null : s.split
      let { current, shown } = s
      if (current === a.id) { // what the old Bot had in front before it, else nothing
        current = s.mru.find((x) => x !== a.id && items.some((i) => i.id === x && i.botId === it.botId)) ?? null
        if (!current) shown = false
      }
      return { ...s, items, split, current, shown, full: shown && s.full }
    }
    case 'swap': return s.split ? { ...s, split: [s.split[1], s.split[0]] } : s
    case 'half': { const half = clampHalf(a.half); return half === s.half ? s : { ...s, half } }
    case 'patch': {
      const cur = s.items.find((i) => i.id === a.id)
      if (!cur) return s
      const next = { ...cur, ...a.patch }
      if (next.title === cur.title && next.hint === cur.hint && next.dirty === cur.dirty && next.item === cur.item) return s
      return { ...s, items: s.items.map((i) => (i.id === a.id ? next : i)) }
    }
    case 'reopen': {
      const at = s.closed.findIndex((i) => a.own(i) && !has(s, i.id))
      if (at < 0) return s
      const { dirty: _d, ...item } = s.closed[at]!
      return stageReducer({ ...s, closed: s.closed.filter((_, k) => k !== at) }, { t: 'open', item })
    }
    case 'ratio': { const ratio = clampRatio(a.ratio); return ratio === s.ratio ? s : { ...s, ratio } }
    case 'keep': {
      const gone = s.items.filter((i) => !a.keep(i)).map((i) => i.id)
      return gone.reduce((acc, id) => stageReducer(acc, { t: 'close', id }), s)
    }
  }
}

/** ⌘⇧\: split the focused item with the one viewed before it (it goes on the left), or leave the split. */
export function toggleSplit(): void {
  const s = get()
  if (s.split && s.current && s.split.includes(s.current)) { stageDispatch({ t: 'unsplit' }); return }
  const cur = s.current, prev = s.mru.find((x) => x !== cur && has(s, x))
  if (cur && prev) stageDispatch({ t: 'split', id: prev, with: cur, side: 'left', focus: cur })
}

/** The ids on show, left to right. */
export const shownIds = (s: StageState): string[] => (!s.shown || !s.current ? [] : s.split?.includes(s.current) ? s.split : [s.current])
export const itemOf = (s: StageState, id: string | null | undefined): StageItem | undefined => (id ? s.items.find((i) => i.id === id) : undefined)
export const currentItem = (s: StageState): StageItem | undefined => itemOf(s, s.current)

/** A viewer item as a Stage item: canvases and docs are 'canvas', files and attachments 'file', everything else the generic viewer (meeting, code log, UI card, preview). */
export function itemFor(item: PanelItem, botId: string): OpenItem {
  if (item.type === 'code' && !/^(diff|task):/.test(item.id)) return { kind: 'code', ref: item.id, botId, title: item.title, item } // a coding session's terminal is a tab of its own (CodeTab); `term:<id>` is a bare coding terminal
  const kind = item.type === 'canvas' || item.type === 'doc' ? 'canvas' : item.type === 'file' || item.type === 'attachment' ? 'file' : 'viewer'
  return { kind, ref: `${item.type}:${item.id}`, botId, title: item.title, item }
}
/** The Bot's screen as a tab (kind `computer`, ref = the Bot's id): one per Bot. */
export const computerItem = (bot: { id: string; name: string }): OpenItem => ({ kind: 'computer', ref: bot.id, botId: bot.id, title: `${bot.name}'s screen` })
/** The file or canvas this Bot's owner has on screen: sent with each message as "viewing X". */
export function viewingItem(s: StageState, botId: string): PanelItem | null {
  for (const id of shownIds(s)) { const i = itemOf(s, id); if (i?.botId === botId && i.item) return i.item }
  return null
}

// ---- persistence: per window, in the renderer's local store ----
const KEY = 'boathouse.stage'
const OLD_KEY = 'boathouse.workbench'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0
/** Kinds of the old tab strip that have no home on the Stage. */
const GONE = new Set(['new', 'thread', 'main', 'newtab']) // a New tab is never restored: blank tabs coming back would be clutter

function readItems(list: unknown): StageItem[] {
  const seen = new Set<string>()
  const out: StageItem[] = []
  for (const v of Array.isArray(list) ? list : []) {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if (!str(o.kind) || !str(o.ref) || (!str(o.botId) && o.kind !== 'web') || GONE.has(o.kind)) continue
    const botId = str(o.botId) ? o.botId : '' // a web page saved without a Bot: Stage files it under the main Bot
    const id = itemId(o.kind, o.ref, botId)
    if (seen.has(id)) continue
    seen.add(id)
    const t: StageItem = { id, kind: o.kind, ref: o.ref, botId, title: typeof o.title === 'string' ? o.title : '' }
    const it = o.item as Record<string, unknown> | undefined
    if (it && typeof it === 'object' && str(it.id) && str(it.type)) t.item = { type: it.type as PanelItem['type'], id: it.id, title: typeof it.title === 'string' ? it.title : '', ...(typeof it.version === 'number' ? { version: it.version } : {}), ...(str(it.kind) ? { kind: it.kind } : {}) }
    out.push(t)
  }
  return out
}
/** An old pane source: a tab id, or { kind: 'tab', tabId }. A Bot's main chat pane maps to nothing. */
const paneId = (v: unknown): string | undefined => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return str(v) ? v : o.kind === 'tab' && str(o.tabId) ? o.tabId : undefined
}
/** Old tile tree leaves in reading order. */
function leaves(n: unknown): unknown[] {
  const o = (n && typeof n === 'object' ? n : {}) as Record<string, unknown>
  return 'dir' in o ? [...leaves(o.a), ...leaves(o.b)] : [o.src ?? o.bot]
}

/** Reads the Stage state, or the old workbench state (v1 and v2: tabs, a focused pane, a tile tree). Anything that cannot map is dropped; unsaved text is the item's to restore. */
export function sanitizeState(raw: unknown): StageState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const items = readItems(r.items ?? r.tabs)
  const ids = new Set(items.map((i) => i.id))
  const old = !('items' in r)
  const idOf = (v: unknown): string | undefined => { const id = paneId(v); return id && ids.has(id) ? id : undefined }
  let current = idOf(r.current ?? r.focus)
  let split: [string, string] | null = null
  const pair = old ? leaves(r.layout).map(idOf).filter((x): x is string => !!x) : Array.isArray(r.split) ? r.split.map(idOf).filter((x): x is string => !!x) : []
  if (pair.length >= 2 && pair[0] !== pair[1]) {
    split = [pair[0]!, pair[1]!]
    if (!current) current = split[0]
  }
  const mru = [...(Array.isArray(r.mru) ? r.mru.filter((x): x is string => str(x) && ids.has(x)) : []), ...items.map((i) => i.id)].filter((x, i, a) => a.indexOf(x) === i)
  // The old workbench always showed something (a chat pane counted): the Stage is open only when the focused pane was an item.
  const shown = !!current && (old ? true : r.shown !== false)
  const ratio = typeof r.ratio === 'number' && Number.isFinite(r.ratio) ? clampRatio(r.ratio) : RATIO_DEFAULT
  const half = typeof r.half === 'number' && Number.isFinite(r.half) ? clampHalf(r.half) : HALF_DEFAULT
  return { items, current: current ?? null, split, half, shown, ratio, mru, full: false, closed: [] }
}

export function loadState(st: Store = localStorage): StageState {
  try {
    const cur = st.getItem(scoped(KEY))
    if (cur) return sanitizeState(JSON.parse(cur))
    const old = st.getItem(scoped(OLD_KEY))
    if (!old) return stageInit
    const s = sanitizeState(JSON.parse(old))
    saveState(s, st) // write the new key first: a quit before the next change must not lose the migrated state
    if (!s.items.length || st.getItem(scoped(KEY))) st.removeItem(scoped(OLD_KEY)) // only after the write took
    return s
  } catch { return stageInit }
}
export function saveState(s: StageState, st: Store = localStorage): void {
  try {
    if (!s.items.length) return st.removeItem(scoped(KEY))
    st.setItem(scoped(KEY), JSON.stringify({ v: 3, items: s.items.map(({ dirty: _d, ...i }) => ({ ...i, title: i.title.slice(0, 200), ...(i.item ? { item: { ...i.item, title: i.item.title.slice(0, 200) } } : {}) })), current: s.current, split: s.split, half: s.half, shown: s.shown, ratio: s.ratio, mru: s.mru }))
  } catch { /* private mode */ }
}

// ---- the store: one per window ----
let state: StageState | undefined
const subs = new Set<() => void>()
// The open tabs belong to the server they were opened on: when the connection turns out to be another origin than assumed, drop what loaded early and reload under that origin's key.
onWorkspaceChange(() => { if (state) { state = undefined; subs.forEach((f) => f()) } })
const get = (): StageState => (state ??= typeof localStorage === 'undefined' ? stageInit : loadState())
/** Counts opens and focuses that put something in front on purpose (never a layout restore or a quiet focus): a Stage that mounts after one (Library -> chat) must not undo it with a saved layout. */
let fronts = 0
export const frontCount = (): number => fronts
export function stageDispatch(a: StageAction): void {
  const prev = get(), next = stageReducer(prev, a)
  if (next === state) return
  if (next.shown && (a.t === 'open' || a.t === 'focus' || a.t === 'show' || a.t === 'reopen' || (a.t === 'split' && !a.quiet)) && !(a.t === 'focus' && a.quiet)) fronts++
  state = next
  saveState(next)
  subs.forEach((f) => f())
}
export const stageGet = get
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))
/** Outside React: run `f` after every Stage change. Returns the unsubscribe. */
export const stageSubscribe = subscribe
export const useStage = (): StageState => useSyncExternalStore(subscribe, get)
/** Test hook: replaces the window's state. */
export function stageReset(s: StageState = stageInit): void { state = s; subs.forEach((f) => f()) }

/** Open (or focus) an item from anywhere: a plugin, a chat card, the Library. Select its Bot separately if the chat view is not showing (AppState.openTab does both). */
export const openItem = (item: OpenItem, opts: { beside?: boolean; focus?: boolean } = {}): void => stageDispatch({ t: 'open', item, ...opts })
/** A picked choice replaces the blank item `id` in place. */
export const replaceItem = (id: string, item: OpenItem): void => stageDispatch({ t: 'replace', id, item })

/** The panels a Bot has beside its pages. None is pinned: Details (the Bot pill's name), Library, Computer and Sessions (the New tab, ⌘T), Context (the context ring) and Meetings all open as ordinary closable tabs. All stay with their Bot. */
export const PANEL_NAMES = ['Details', 'Library', 'Meetings', 'Computer', 'Context', 'Sessions'] as const
/** What the owner reads for a panel; the key (`Sessions`) stays stable for ids and saved tabs. */
export const panelLabel = (name: string): string => (name === 'Sessions' ? 'Coding' : name)
export const PINNED_PANELS = [] as readonly PanelName[]
export type PanelName = (typeof PANEL_NAMES)[number]

// ---- layout: split (chat and Stage), full (the Stage fills the window), hidden ("Chat only") ----
export type Layout = 'split' | 'full' | 'hidden'
export const layoutOf = (s: StageState): Layout => (!s.shown ? 'hidden' : s.full ? 'full' : 'split')
let lastFull = false // what ⌘I brings back: the layout the Stage had when it was hidden
export const setLayout = (l: Layout): void => {
  if (l === 'hidden') { lastFull = get().full; stageDispatch({ t: 'hide' }); return }
  stageDispatch({ t: 'show' }); stageDispatch({ t: 'full', on: l === 'full' })
}
/** ⌘I: hide the Stage, or bring back the split or full view it had. */
export const toggleStage = (): void => { const s = get(); if (s.shown) { lastFull = s.full; stageDispatch({ t: 'hide' }) } else setLayout(lastFull ? 'full' : 'split') }
/** ⌘⇧B: split, full, hidden. A narrow window has no split (the Stage takes the window), so it flips full and hidden. */
export function cycleLayout(narrow = false): void {
  const l = layoutOf(get())
  if (l === 'hidden') { setLayout(narrow ? 'full' : 'split'); return }
  if (l === 'split' && !narrow) { setLayout('full'); return }
  lastFull = true; stageDispatch({ t: 'hide' }) // full (or, narrow, split: the Stage already has the window)
}
export const nextLayout = (l: Layout, narrow = false): Layout => (l === 'hidden' ? (narrow ? 'full' : 'split') : l === 'split' && !narrow ? 'full' : 'hidden')

/** Open one of a Bot's panels as a tab beside its pages. */
export function openPanel(botId: string, name: PanelName, opts: { beside?: boolean } = {}): void {
  openItem({ kind: 'pane', ref: name, botId, title: panelLabel(name) }, opts)
}
