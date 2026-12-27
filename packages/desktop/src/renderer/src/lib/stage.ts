import { useSyncExternalStore } from 'react'
import type { PanelItem } from './panel'
import { onWorkspaceChange, scoped } from './workspace'
import { HALF_MAX, HALF_MIN, addPane, clampHalf, emptyIndex, fillPane, neighbour, removePane, sanitizeGroup, swapPanes, type Dir, type Edge, type SplitGroup } from './splitGrid'
export { HALF_MAX, HALF_MIN, clampHalf }
export type { Edge, SplitGroup }

/**
 * The Stage: what sits beside the chat. One current item (or a grid of up to four: lib/splitGrid.ts), hidden when nothing is open. Pure model, reducer and a tiny
 * store (the UI is components/Stage.tsx). The chat is never an item: it is always present.
 *
 * - An item is { kind, ref } owned by one Bot (or crew). A browser or pane item's id also includes its Bot, so two Bots can open one address.
 * - `current` is the focused item; `split` is the group (panes in reading order, one may be empty); the group shows at once while `current` is one of its items, and waits (intact) while another item is in front.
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
  /** A reusable preview tab (a file picked from the tree): the next preview of the same kind replaces it; double-click, Keep open, an edit or opening it for real keeps it. */
  preview?: boolean
}
/** What a caller passes to open an item. */
export type OpenItem = Omit<StageItem, 'id' | 'dirty'> & { id?: string }

export interface StageState {
  items: StageItem[]
  current: string | null
  split: SplitGroup | null
  /** Divider share: the left column's width in a two-column grid, and (the single stacked column [2]) the top pane's height, so a saved two-item split keeps its meaning. */
  half: number
  /** The top pane's height share in each column of a two-column grid (the single column uses `half`). */
  rows: [number, number]
  /** Set only while the EMPTY pane has focus (its index in `split`); `current` then stays the last real item. Cleared by any focus on an item. */
  pane: number | null
  shown: boolean
  /** The Stage's share of the window width while the chat shows beside it. */
  ratio: number
  mru: string[]
  /** Full: the Stage fills the window and the chat opens from the Bot name. Saved with the layout, so a maximized panel comes back after a restart. */
  full: boolean
  /** Recently closed tabs, newest first (⌘⇧T reopens). Kept across restarts (saveState, own key). */
  closed: StageItem[]
}
export const CLOSED_MAX = 10
/** Kinds ⌘⇧T never brings back: a blank New tab, and the Bot's own browser pages (the Bot opens those). */
const NOT_REOPENED = new Set(['newtab', 'botweb', 'browser'])
export const RATIO_MIN = 0.3
export const RATIO_MAX = 0.75
export const RATIO_DEFAULT = 0.58
export const HALF_DEFAULT = 0.5
export const stageInit: StageState = { items: [], current: null, split: null, half: HALF_DEFAULT, rows: [HALF_DEFAULT, HALF_DEFAULT], pane: null, shown: false, ratio: RATIO_DEFAULT, mru: [], full: false, closed: [] }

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
  /**
   * Put `id` in a split beside `with` (default: the focused item, else the one viewed before). `side` is where `id` goes; `focus` is the item that keeps focus (default `id`).
   * Without `edge` that is the old pair: it replaces any group with [1,1]. With `edge`, `id` joins the group `with` is in (a fresh one from that item alone) on that edge (splitGrid.addPane; invalid edge: no-op).
   * `id` null/omitted adds an EMPTY pane (edge default: `side`, else right) and focuses it; an `id` already in the group moves.
   */
  | { t: 'split'; id?: string | null; with?: string; side?: 'left' | 'right'; edge?: Edge; focus?: string; /** Do not show a hidden Stage (restoring a Bot's split on a Bot switch). */ quiet?: boolean }
  /** Restore a whole group (a Bot's remembered split). Panes whose item is gone drop out. */
  | { t: 'group'; group: SplitGroup; focus?: string; quiet?: boolean }
  /** Put `id` in pane `index` (the empty one, usually) and focus it; an id already in another pane swaps places with it. */
  | { t: 'fillPane'; index: number; id: string }
  /** Remove an EMPTY pane (Esc on the picker). */
  | { t: 'cancelPane'; index: number }
  /** Close a pane only: its tab stays open in the strip. The layout collapses and focus moves to a neighbour; one pane left means no split. */
  | { t: 'closePane'; index: number }
  | { t: 'focusPane'; index: number }
  | { t: 'focusDir'; dir: Dir }
  /** Focus the next (1) or previous (-1) pane in reading order, wrapping. */
  | { t: 'cyclePane'; dir: 1 | -1 }
  /** Swap two panes (default: the first two). */
  | { t: 'swap'; a?: number; b?: number }
  /** Move a tab to another Bot's tab set (any kind but the ones tied to one Bot: see BOUND). The Bot it leaves keeps its other tabs; a split holding it ends. */
  | { t: 'move'; id: string; botId: string }
  | { t: 'half'; half: number }
  | { t: 'rows'; y: [number, number] }
  | { t: 'patch'; id: string; patch: Partial<Pick<StageItem, 'title' | 'hint' | 'dirty' | 'item'>> }
  /** ⌘⇧T: reopen the newest closed tab `own` accepts (the current Bot's), in front. */
  | { t: 'reopen'; own: (i: StageItem) => boolean }
  /** Keep a preview tab: it stops being replaced by the next preview. */
  | { t: 'pin'; id: string }
  | { t: 'ratio'; ratio: number }
  | { t: 'keep'; keep: (i: StageItem) => boolean }

export const clampRatio = (r: number): number => Math.min(RATIO_MAX, Math.max(RATIO_MIN, r))
const touch = (mru: string[], id: string): string[] => [id, ...mru.filter((x) => x !== id)]
const has = (s: StageState, id: string): boolean => s.items.some((i) => i.id === id)

/** Focus `id`: shown, and most recent. `split` is a group that outlives focus: an id outside it shows alone, full width, and the group waits (shownIds); focusing a member brings it back. */
function show(s: StageState, id: string): StageState {
  if (!has(s, id)) return s
  const mru = touch(s.mru, id)
  if (s.current === id && s.shown && mru[0] === s.mru[0] && s.pane === null) return s
  return { ...s, current: id, shown: true, mru, pane: null }
}

const inGroup = (s: StageState, id: string): boolean => !!s.split?.ids.includes(id)
const realIds = (g: SplitGroup): string[] => g.ids.filter((x): x is string => x !== null)
const pairGroup = (a: string, b: string): SplitGroup => ({ ids: [a, b], cols: [1, 1] })
/** Where focus lands when pane `index` of `g` goes: the neighbour on the left, above, right, then below, else any other item. */
function focusAfter(g: SplitGroup, index: number): string | null {
  for (const d of ['left', 'up', 'right', 'down'] as const) { const n = neighbour(g, index, d); const id = n === null ? null : g.ids[n]; if (id) return id }
  return g.ids.find((x, i) => x && i !== index) ?? null
}
/** `g` without pane `index`: the new group, or (one pane left) null with the survivor in `lone`. `pane` follows the empty pane's new index. */
function collapse(s: StageState, index: number): { split: SplitGroup | null; lone: string | null; pane: number | null } {
  const g = s.split!
  const split = removePane(g, index)
  const lone = split ? null : (g.ids.find((x, i) => x && i !== index) ?? null)
  const pane = split && s.pane !== null && s.pane !== index ? emptyIndex(split) : null
  return { split, lone, pane: pane !== null && pane >= 0 ? pane : null }
}
/** The focused pane's index while a group is on show. */
export const focusedPane = (s: StageState): number => (s.split ? (s.pane ?? (s.current ? s.split.ids.indexOf(s.current) : -1)) : -1)

/** `item` joins `items`: at the end, or (a page link's tab) right after its opener and the tabs already opened from it. */
function placeOpened(items: StageItem[], item: StageItem): StageItem[] {
  let at = item.opener ? items.findIndex((i) => i.id === item.opener) : -1
  if (at < 0) return [...items, item]
  while (items[at + 1]?.opener === item.opener) at++
  return [...items.slice(0, at + 1), item, ...items.slice(at + 1)]
}

export function stageReducer(s: StageState, a: StageAction): StageState {
  const n = reduce(s, a)
  return n.pane !== null && n.split?.ids[n.pane] !== null ? { ...n, pane: null } : n // the empty pane focus ends with the empty pane
}

function reduce(s: StageState, a: StageAction): StageState {
  switch (a.t) {
    case 'open': {
      const id = a.item.id ?? itemId(a.item.kind, a.item.ref, a.item.botId)
      const old = a.item.preview && !has(s, id) ? s.items.find((i) => i.preview && i.kind === a.item.kind && i.botId === a.item.botId) : undefined
      if (old) return stageReducer(s, { t: 'replace', id: old.id, item: a.item }) // the preview tab shows the next file in its place
      const next: StageState = has(s, id)
        ? { ...s, items: s.items.map((i) => (i.id === id ? { ...i, title: a.item.title || i.title, ...(a.item.item ? { item: a.item.item } : {}), ...(a.item.preview ? {} : { preview: undefined }) } : i)) } // opening it for real keeps it
        : { ...s, items: placeOpened(s.items, { ...a.item, id }) }
      if (a.focus === false) return { ...next, mru: next.mru.includes(id) ? next.mru : [...next.mru, id] } // a background tab is the least recently viewed
      // Opened beside while the empty pane has the keyboard: it fills that pane.
      if (a.beside && s.shown && s.pane !== null && s.split && !inGroup(s, id)) return stageReducer(next, { t: 'fillPane', index: s.pane, id })
      // Beside: two things at most. Only when something else is on show; otherwise it is a plain open.
      if (a.beside && s.shown && s.current && s.current !== id && !inGroup(s, id)) {
        const cur = s.current // an explicit split: it replaces any other group
        return { ...next, split: pairGroup(cur, id), pane: null, current: id, shown: true, mru: touch(s.mru, id) }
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
      return show({ ...s, items, current: s.current && swap(s.current), split: s.split && { ...s.split, ids: s.split.ids.map((x) => x && swap(x)) }, pane: null, mru: s.mru.map(swap) }, id)
    }
    case 'focus': return a.quiet && !s.shown ? (has(s, a.id) && s.current !== a.id ? { ...s, current: a.id, mru: touch(s.mru, a.id) } : s) : show(s, a.id)
    case 'close': {
      if (!has(s, a.id)) return s
      const items = s.items.filter((i) => i.id !== a.id)
      const mru = s.mru.filter((x) => x !== a.id)
      let { current, split, shown, pane } = s
      if (split?.ids.includes(a.id)) {
        const at = split.ids.indexOf(a.id), next = current === a.id ? focusAfter(split, at) : null
        const c = collapse(s, at)
        split = c.split; pane = c.pane
        if (current === a.id) current = split ? next : c.lone
      } else if (current === a.id) current = mru.find((x) => items.some((i) => i.id === x)) ?? items.at(-1)?.id ?? null
      if (!current) shown = false
      const gone = s.items.find((i) => i.id === a.id)!
      const closed = NOT_REOPENED.has(gone.kind) ? s.closed : [{ ...gone, dirty: undefined }, ...s.closed.filter((c) => c.id !== a.id)].slice(0, CLOSED_MAX)
      return { ...s, items, mru, current, split, pane, shown, full: shown && s.full, closed }
    }
    case 'show': return s.shown ? s : { ...s, shown: true }
    case 'hide': return s.shown || s.full ? { ...s, shown: false, full: false } : s
    case 'full': { const on = a.on ?? !s.full; return on === s.full ? s : { ...s, full: on, shown: s.shown || on } }
    case 'unsplit': return s.split ? { ...s, split: null, pane: null } : s
    case 'split': {
      if (a.id && !a.edge) { // the old pair: `id` beside `with`, replacing any group
        const partner = a.with ?? (s.current !== a.id ? s.current : s.mru.find((x) => x !== a.id && has(s, x))) ?? null
        if (!partner || partner === a.id || !has(s, a.id) || !has(s, partner)) return s
        const split = a.side === 'left' ? pairGroup(a.id, partner) : pairGroup(partner, a.id)
        const focus = a.focus && has(s, a.focus) ? a.focus : a.id // a restored group can wait while another tab is in front
        return { ...s, split, pane: null, current: focus, shown: a.quiet ? s.shown : true, mru: touch(touch(s.mru, partner), focus) }
      }
      const edge = a.edge ?? a.side ?? 'right'
      const anchor = a.with ?? s.current
      if (!anchor || !has(s, anchor) || (a.id && !has(s, a.id)) || a.id === anchor) return s
      let g: SplitGroup | null = s.split?.ids.includes(anchor) ? s.split : null
      if (g && a.id && g.ids.includes(a.id)) g = removePane(g, g.ids.indexOf(a.id)) // a tab already in the grid moves
      if (g && !g.ids.includes(anchor)) g = null
      const split = addPane(g, anchor, a.id ?? null, edge)
      if (!split) return s
      const empty = emptyIndex(split)
      const focus = a.id ? (a.focus && has(s, a.focus) ? a.focus : a.id) : (s.current && split.ids.includes(s.current) ? s.current : anchor)
      return { ...s, split, pane: a.id ? null : empty, current: focus, shown: a.quiet ? s.shown : true, mru: touch(touch(s.mru, anchor), focus) }
    }
    case 'group': {
      const split = sanitizeGroup(a.group, new Set(s.items.map((i) => i.id)))
      if (!split || split.ids.length < 2) return s
      const real = realIds(split)
      const focus = a.focus && has(s, a.focus) ? a.focus : real[0]!
      const mru = [...real].reverse().reduce((m, id) => touch(m, id), s.mru)
      return { ...s, split, pane: null, current: focus, shown: a.quiet ? s.shown : true, mru: touch(mru, focus) }
    }
    case 'fillPane': {
      if (!s.split || !has(s, a.id) || a.index < 0 || a.index >= s.split.ids.length) return s
      return { ...s, split: fillPane(s.split, a.index, a.id), pane: null, current: a.id, shown: true, mru: touch(s.mru, a.id) }
    }
    case 'cancelPane': {
      if (!s.split || s.split.ids[a.index] !== null) return s
      const c = collapse(s, a.index)
      return { ...s, split: c.split, pane: c.pane, current: c.lone ?? s.current }
    }
    case 'closePane': {
      if (!s.split || a.index < 0 || a.index >= s.split.ids.length) return s
      const id = s.split.ids[a.index]!, next = id !== null && s.current === id ? focusAfter(s.split, a.index) : null
      const c = collapse(s, a.index)
      const current = id !== null && s.current === id ? (c.split ? next : c.lone) : (c.lone ?? s.current)
      return { ...s, split: c.split, pane: c.pane, current, mru: current ? touch(s.mru, current) : s.mru }
    }
    case 'focusPane': {
      const g = s.split
      if (!g || !s.shown || !s.current || !g.ids.includes(s.current)) return s
      const id = g.ids[a.index]
      if (id === undefined) return s
      return id === null ? (s.pane === a.index ? s : { ...s, pane: a.index }) : show(s, id)
    }
    case 'focusDir': {
      const g = s.split, at = focusedPane(s)
      if (!g || at < 0 || !s.shown) return s
      const to = neighbour(g, at, a.dir)
      return to === null ? s : reduce(s, { t: 'focusPane', index: to })
    }
    case 'cyclePane': {
      const g = s.split, at = focusedPane(s)
      if (!g || at < 0) return s
      return reduce(s, { t: 'focusPane', index: (at + a.dir + g.ids.length) % g.ids.length })
    }
    case 'move': {
      const it = s.items.find((i) => i.id === a.id)
      if (!it || BOUND.has(it.kind) || it.botId === a.botId) return s
      const items = s.items.map((i) => (i.id === a.id ? { ...i, botId: a.botId } : i))
      let { current, shown, split, pane } = s
      let lone: string | null = null, near: string | null = null
      if (split?.ids.includes(a.id)) { // its pane goes; the rest of the group (the old Bot's) stays
        const at = split.ids.indexOf(a.id)
        near = focusAfter(split, at)
        const c = collapse(s, at)
        split = c.split; lone = c.lone; pane = c.pane
      }
      if (current === a.id && (split ? near : lone)) current = split ? near : lone
      else if (current === a.id) { // what the old Bot had in front before it, else nothing
        current = s.mru.find((x) => x !== a.id && items.some((i) => i.id === x && i.botId === it.botId)) ?? null
        if (!current) shown = false
      }
      return { ...s, items, split, pane, current, shown, full: shown && s.full }
    }
    case 'swap': {
      if (!s.split) return s
      const i = a.a ?? 0, j = a.b ?? 1, split = swapPanes(s.split, i, j)
      return split === s.split ? s : { ...s, split, pane: s.pane === i ? j : s.pane === j ? i : s.pane }
    }
    case 'half': { const half = clampHalf(a.half); return half === s.half ? s : { ...s, half } }
    case 'rows': { const rows: [number, number] = [clampHalf(a.y[0]), clampHalf(a.y[1])]; return rows[0] === s.rows[0] && rows[1] === s.rows[1] ? s : { ...s, rows } }
    case 'patch': {
      const cur = s.items.find((i) => i.id === a.id)
      if (!cur) return s
      const next = { ...cur, ...a.patch, ...(a.patch.dirty ? { preview: undefined } : {}) } // unsaved edits keep a preview tab
      if (next.title === cur.title && next.hint === cur.hint && next.dirty === cur.dirty && next.item === cur.item && next.preview === cur.preview) return s
      return { ...s, items: s.items.map((i) => (i.id === a.id ? next : i)) }
    }
    case 'reopen': {
      const at = s.closed.findIndex((i) => a.own(i) && !has(s, i.id))
      if (at < 0) return s
      const { dirty: _d, ...item } = s.closed[at]!
      return stageReducer({ ...s, closed: s.closed.filter((_, k) => k !== at) }, { t: 'open', item })
    }
    case 'pin': return s.items.some((i) => i.id === a.id && i.preview) ? { ...s, items: s.items.map((i) => (i.id === a.id ? { ...i, preview: undefined } : i)) } : s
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
  if (s.split && s.current && s.split.ids.includes(s.current)) { stageDispatch({ t: 'unsplit' }); return }
  const cur = s.current, prev = s.mru.find((x) => x !== cur && has(s, x))
  if (cur && prev) stageDispatch({ t: 'split', id: prev, with: cur, side: 'left', focus: cur })
}

/** The ids on show, in reading order (an empty pane is not an id: see shownPanes). */
export const shownIds = (s: StageState): string[] => shownPanes(s).filter((x): x is string => x !== null)
/** The panes on show in reading order; null is the empty pane. */
export const shownPanes = (s: StageState): (string | null)[] => (!s.shown || !s.current ? [] : s.split?.ids.includes(s.current) ? s.split.ids : [s.current])
/** Index of the empty pane on show, or -1. */
export const emptyPane = (s: StageState): number => shownPanes(s).indexOf(null)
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
    const t: StageItem = { id, kind: o.kind, ref: o.ref, botId, title: typeof o.title === 'string' ? o.title : '', ...(o.preview === true ? { preview: true } : {}) }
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
  let split: SplitGroup | null = null
  if (old) { // the old tile tree: its first two items become a pair
    const pair = leaves(r.layout).map(idOf).filter((x): x is string => !!x)
    if (pair.length >= 2 && pair[0] !== pair[1]) split = { ids: [pair[0]!, pair[1]!], cols: [1, 1] }
  } else split = sanitizeGroup(r.split, ids) // the new group, or the old [left, right] pair
  if (split && split.ids.length < 2) split = null
  if (split && !current) current = split.ids.find((x) => x !== null) ?? undefined
  const mru = [...(Array.isArray(r.mru) ? r.mru.filter((x): x is string => str(x) && ids.has(x)) : []), ...items.map((i) => i.id)].filter((x, i, a) => a.indexOf(x) === i)
  // The old workbench always showed something (a chat pane counted): the Stage is open only when the focused pane was an item.
  const shown = !!current && (old ? true : r.shown !== false)
  const ratio = typeof r.ratio === 'number' && Number.isFinite(r.ratio) ? clampRatio(r.ratio) : RATIO_DEFAULT
  const half = typeof r.half === 'number' && Number.isFinite(r.half) ? clampHalf(r.half) : HALF_DEFAULT
  const y = Array.isArray(r.rows) ? r.rows : []
  const rows: [number, number] = [typeof y[0] === 'number' && Number.isFinite(y[0]) ? clampHalf(y[0]) : HALF_DEFAULT, typeof y[1] === 'number' && Number.isFinite(y[1]) ? clampHalf(y[1]) : HALF_DEFAULT]
  return { items, current: current ?? null, split, half, rows, pane: null, shown, ratio, mru, full: shown && r.full === true, closed: [] }
}

const CLOSED_KEY = 'boathouse.stage.closed'
/** Recently closed tabs survive a restart (Chrome's Recently closed): kept apart from the open tabs, so closing the last tab still leaves them. */
const readClosed = (st: Store): StageItem[] => { try { return readItems(JSON.parse(st.getItem(scoped(CLOSED_KEY)) ?? '[]')).slice(0, CLOSED_MAX) } catch { return [] } }
export function loadState(st: Store = localStorage): StageState {
  const s = loadOpenState(st)
  const closed = readClosed(st)
  return closed.length ? { ...s, closed } : s
}
function loadOpenState(st: Store): StageState {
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
    if (s.closed.length) st.setItem(scoped(CLOSED_KEY), JSON.stringify(s.closed.slice(0, CLOSED_MAX).map(({ dirty: _d, ...i }) => ({ ...i, title: i.title.slice(0, 200) })))); else st.removeItem(scoped(CLOSED_KEY))
    if (!s.items.length) return st.removeItem(scoped(KEY))
    st.setItem(scoped(KEY), JSON.stringify({ v: 3, items: s.items.map(({ dirty: _d, ...i }) => ({ ...i, title: i.title.slice(0, 200), ...(i.item ? { item: { ...i.item, title: i.item.title.slice(0, 200) } } : {}) })), current: s.current, split: s.split, half: s.half, rows: s.rows, shown: s.shown, ratio: s.ratio, mru: s.mru, full: s.full }))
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
  if (next.shown && (a.t === 'open' || a.t === 'focus' || a.t === 'show' || a.t === 'reopen' || ((a.t === 'split' || a.t === 'group') && !a.quiet) || a.t === 'fillPane') && !(a.t === 'focus' && a.quiet)) fronts++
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

/** Tabs opened in the background that the owner has not looked at yet: the strip marks them with a small dot until they come to the front. In memory only. */
const unseen = new Set<string>()
const unseenSubs = new Set<() => void>()
const unseenEmit = (): void => unseenSubs.forEach((f) => f())
stageSubscribe(() => { // coming to the front is seeing it; a closed tab is gone
  const cur = get()
  let hit = false
  for (const id of [...unseen]) if ((id === cur.current && cur.shown) || !has(cur, id)) { unseen.delete(id); hit = true }
  if (hit) unseenEmit()
})
export const isUnseen = (id: string): boolean => unseen.has(id)
/** Marks a tab that is not in front as having something new. */
export const markUnseen = (id: string): void => { const s = get(); if (!unseen.has(id) && has(s, id) && !(s.current === id && s.shown)) { unseen.add(id); unseenEmit() } }
let snapKey = '', snap: ReadonlySet<string> = new Set()
function unseenSnap(): ReadonlySet<string> { const k = [...unseen].join('\n'); if (k !== snapKey) { snapKey = k; snap = new Set(unseen) } return snap }
export const useUnseenTabs = (): ReadonlySet<string> => useSyncExternalStore((f) => (unseenSubs.add(f), () => void unseenSubs.delete(f)), unseenSnap)

/**
 * THE focus rule for opening a tab (every open goes through here, or AppState.openTab, which calls it).
 * `focus: false` (a background open): the tab joins the strip with a "new" dot; the active tab, the visible pane or split, the selected Bot and keyboard focus (the composer) stay put.
 * Use it for anything the owner did not ask to look at right now: a Bot opening a page, file, doc or panel, a coding session a Bot started, a cmd/middle click.
 * Default (focus): only an explicit owner navigation whose point is to view the thing (New tab, cmd+T, a plain click on a link, Open from a menu, a card's Open button).
 * Approvals a background tab needs still surface as cards and notifications; they do not depend on the tab being in front.
 */
export function openItem(item: OpenItem, opts: { beside?: boolean; focus?: boolean } = {}): void {
  const id = item.id ?? itemId(item.kind, item.ref, item.botId)
  const added = opts.focus === false && !has(get(), id)
  stageDispatch({ t: 'open', item, ...opts })
  if (added) { unseen.add(id); unseenEmit() }
}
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
