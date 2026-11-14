import { useSyncExternalStore } from 'react'
import type { PanelItem } from './panel'
import { mainOf, threadsOf } from './threads'
import { leaves, MAX_PANES, place, remove, replaceLeaf, sanitize, setRatio, type DropZone, type Path, type TileNode } from './tiles'

/**
 * The workbench: one strip of tabs per window, any of them tileable. Pure model, reducer and a tiny store (the UI is components/Workbench.tsx).
 *
 * - A tab is { kind, ref } owned by one Bot. A Browser tab's id also includes its Bot, so two Bots can open one address.
 * - `layout` is the tile tree; its leaves are pane ids (see PaneSource). null = one pane showing `focus`.
 * - A pane's content is a Bot's Main chat (`main:<botId>`, never a tab) or one tab. Closing a pane leaves its tab in the strip, closing the tab closes its pane.
 */
export interface WbTab {
  id: string
  kind: string
  /** The owning Bot (colour, character, ⌘T and ⌘N target). */
  botId: string
  /** What the tab shows, unique within its kind: a thread id, a canvas/file id, a URL. */
  ref: string
  title: string
  pinned?: boolean
  /** Unsaved edits: shows the dot in the strip and makes the default `canClose` ask. A tab component sets it with `setDirty`. */
  dirty?: boolean
  /** Viewer payload for canvas/file tabs. */
  item?: PanelItem
}
/** What a caller passes to open a tab. */
export type OpenTab = Omit<WbTab, 'id' | 'pinned' | 'dirty'> & { id?: string }

export interface WbState {
  tabs: WbTab[]
  focus: string | null
  layout: TileNode | null
  /** The tab each Bot had focused last (a rail click returns to it). */
  last: Record<string, string>
}
export const wbInit: WbState = { tabs: [], focus: null, layout: null, last: {} }

/** What a pane shows: a Bot's Main chat (it lives on the rail, not the strip) or a tab. A pane id is `main:<botId>` or the tab id. */
export type PaneSource = { kind: 'main'; botId: string } | { kind: 'tab'; tabId: string }
const MAIN = 'main:'
export const mainPaneId = (botId: string): string => MAIN + botId
export const isMainPane = (id: string | null | undefined): boolean => !!id && id.startsWith(MAIN) && id.length > MAIN.length
export const mainBotOf = (id: string | null | undefined): string | undefined => (isMainPane(id) ? id!.slice(MAIN.length) : undefined)
export const sourceOf = (id: string): PaneSource => (isMainPane(id) ? { kind: 'main', botId: id.slice(MAIN.length) } : { kind: 'tab', tabId: id })
export const paneIdOf = (src: PaneSource): string => (src.kind === 'main' ? mainPaneId(src.botId) : src.tabId)

export const tabId = (kind: string, ref: string, botId?: string): string => kind === 'browser' && botId ? `${kind}:${botId}:${ref}` : `${kind}:${ref}`
export const threadTabId = (threadId: string): string => tabId('thread', threadId)

export type WbAction =
  | { t: 'open'; tab: OpenTab; beside?: boolean; focus?: boolean; /** The Bot's Main chat: a pane already showing it becomes this tab, so one chat is never in two panes. */ absorbMain?: boolean }
  | { t: 'main'; botId: string; beside?: boolean }
  | { t: 'replace'; id: string; tab: OpenTab }
  | { t: 'focus'; id: string }
  | { t: 'close'; id: string }
  | { t: 'closePane'; id: string }
  | { t: 'exitSplit' }
  | { t: 'move'; id: string; before: string }
  | { t: 'pin'; id: string }
  | { t: 'patch'; id: string; patch: Partial<Pick<WbTab, 'title' | 'dirty' | 'item'>> }
  | { t: 'drop'; id: string; target: string; zone: DropZone }
  | { t: 'ratio'; path: Path; ratio: number }
  | { t: 'step'; dir: 1 | -1 }
  | { t: 'nth'; n: number }
  | { t: 'keep'; keep: (t: WbTab) => boolean; /** Main-chat panes of Bots this rejects go too. */ bots?: (botId: string) => boolean }

const norm = (n: TileNode | null): TileNode | null => (n && 'dir' in n ? n : null)
const paneIds = (s: WbState): string[] => (s.layout ? leaves(s.layout) : s.focus ? [s.focus] : [])

/** Focus `id`: its pane if it is tiled, else it takes the focused pane's place. */
function show(s: WbState, id: string): WbState {
  const tab = s.tabs.find((t) => t.id === id)
  if (!tab && !isMainPane(id)) return s
  let layout = s.layout
  if (layout && !leaves(layout).includes(id) && s.focus && leaves(layout).includes(s.focus)) layout = replaceLeaf(layout, s.focus, id)
  if (layout === s.layout && s.focus === id && (!tab || s.last[tab.botId] === id)) return s
  return { ...s, layout, focus: id, last: tab ? { ...s.last, [tab.botId]: id } : s.last }
}

/** Take a pane off the screen (its tab stays in the strip): tiled, its sibling grows; alone, the focus falls to the first tab. */
function unshow(s: WbState, id: string): WbState {
  if (s.layout && leaves(s.layout).includes(id)) return wbReducer(s, { t: 'closePane', id })
  return s.focus === id ? { ...s, focus: s.tabs[0]?.id ?? null } : s
}

/** Where a new tab goes: after its Bot's last tab, so a Bot's tabs stay together; else at the end. */
function insertAt(tabs: WbTab[], tab: WbTab): WbTab[] {
  let at = -1
  tabs.forEach((t, i) => { if (t.botId === tab.botId && !t.pinned) at = i })
  const out = [...tabs]
  out.splice(at < 0 ? out.length : at + 1, 0, tab)
  return out
}

/** The pane to land on when `id` goes away: the nearest tab of the same Bot (left first), else that Bot's Main chat. */
function neighbourOf(tabs: WbTab[], id: string): string | null {
  const i = tabs.findIndex((t) => t.id === id)
  if (i < 0) return null
  const bot = tabs[i]!.botId
  const pick = (r: WbTab[]) => r.find((t) => t.botId === bot)
  return (pick([...tabs.slice(0, i)].reverse()) ?? pick(tabs.slice(i + 1)))?.id ?? mainPaneId(bot)
}

export function wbReducer(s: WbState, a: WbAction): WbState {
  switch (a.t) {
    case 'open': {
      const id = a.tab.id ?? tabId(a.tab.kind, a.tab.ref, a.tab.botId)
      const mp = mainPaneId(a.tab.botId)
      if (a.absorbMain && s.layout && leaves(s.layout).includes(mp)) {
        // A stale bare Main pane can coexist with its tab after a restored layout. Keep the existing tab pane; never show the chat twice.
        s = leaves(s.layout).includes(id)
          ? { ...s, layout: remove(s.layout, mp), focus: s.focus === mp ? id : s.focus }
          : { ...s, layout: replaceLeaf(s.layout, mp, id), focus: s.focus === mp ? id : s.focus }
      }
      const have = s.tabs.find((t) => t.id === id)
      const next: WbState = have
        ? { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, title: a.tab.title || t.title, ...(a.tab.item ? { item: a.tab.item } : {}) } : t)) }
        : { ...s, tabs: insertAt(s.tabs, { ...a.tab, id }) }
      if (a.focus === false) return next
      // Beside: its own pane to the right of the focused one (past the cap, or already tiled, it just takes focus like any open).
      if (a.beside && s.focus && s.focus !== id && !paneIds(s).includes(id) && paneIds(s).length < MAX_PANES) {
        const botId = next.tabs.find((t) => t.id === id)!.botId
        return { ...next, layout: norm(place(s.layout, s.focus, id, 'right')), focus: id, last: { ...s.last, [botId]: id } }
      }
      return show(next, id)
    }
    case 'main': { // a Bot's Main chat in the focused pane, or its own pane beside; where it already shows, that pane takes focus
      const id = mainPaneId(a.botId)
      if (a.beside && s.focus && s.focus !== id && !paneIds(s).includes(id) && paneIds(s).length < MAX_PANES) return { ...s, layout: norm(place(s.layout, s.focus, id, 'right')), focus: id }
      return show(s, id)
    }
    case 'replace': { // a blank "New tab" becomes what was picked, in the same strip and pane position
      const at = s.tabs.findIndex((t) => t.id === a.id)
      const id = a.tab.id ?? tabId(a.tab.kind, a.tab.ref, a.tab.botId)
      if (at < 0) return wbReducer(s, { t: 'open', tab: a.tab })
      if (id === a.id) return s
      if (s.tabs.some((t) => t.id === id)) { const gone = wbReducer(s, { t: 'close', id: a.id }); return show(wbReducer(gone, { t: 'open', tab: a.tab, focus: false }), id) } // already open: focus that one, the blank goes
      const tabs = [...s.tabs]; tabs[at] = { ...a.tab, id }
      const last = Object.fromEntries(Object.entries(s.last).filter(([, v]) => v !== a.id))
      const next: WbState = { ...s, tabs, last, layout: s.layout ? replaceLeaf(s.layout, a.id, id) : null, focus: s.focus === a.id ? id : s.focus }
      return s.focus === a.id ? show(next, id) : next
    }
    case 'focus': return show(s, a.id)
    case 'close': {
      if (!s.tabs.some((t) => t.id === a.id)) return s
      const tabs = s.tabs.filter((t) => t.id !== a.id)
      const last = Object.fromEntries(Object.entries(s.last).filter(([, v]) => v !== a.id))
      let layout = s.layout, focus = s.focus
      if (layout && leaves(layout).includes(a.id)) {
        const rest = leaves(layout).filter((x) => x !== a.id)
        layout = remove(layout, a.id)
        // 'remove' ends tiling when one pane is left; the survivor becomes the single pane
        if (!layout && rest[0]) focus = focus === a.id ? rest[0] : focus
        else if (focus === a.id) focus = rest[Math.max(0, leaves(s.layout!).indexOf(a.id) - 1)] ?? rest[0] ?? null
      } else if (focus === a.id) focus = neighbourOf(s.tabs, a.id)
      const out: WbState = { ...s, tabs, layout, focus, last }
      return focus ? show(out, focus) : out
    }
    case 'closePane': {
      if (!s.layout || !leaves(s.layout).includes(a.id)) return s
      const order = leaves(s.layout)
      const layout = remove(s.layout, a.id)
      const rest = order.filter((x) => x !== a.id)
      const focus = s.focus === a.id ? (rest[Math.max(0, order.indexOf(a.id) - 1)] ?? rest[0]!) : s.focus
      return show({ ...s, layout, focus }, focus!)
    }
    case 'exitSplit': return s.layout ? { ...s, layout: null } : s
    case 'move': {
      const ids = s.tabs.map((t) => t.id), from = ids.indexOf(a.id), to = ids.indexOf(a.before)
      if (from < 0 || to < 0 || from === to) return s
      const tabs = [...s.tabs]
      const [m] = tabs.splice(from, 1)
      tabs.splice(tabs.findIndex((t) => t.id === a.before) + (from < to ? 1 : 0), 0, m!)
      return { ...s, tabs }
    }
    case 'pin': {
      const t = s.tabs.find((x) => x.id === a.id)
      if (!t) return s
      const pinned = !t.pinned
      const rest = s.tabs.filter((x) => x.id !== a.id)
      const me = { ...t, pinned }
      if (!pinned) return { ...s, tabs: s.tabs.map((x) => (x.id === a.id ? me : x)) }
      const firstFree = rest.findIndex((x) => !x.pinned)
      rest.splice(firstFree < 0 ? rest.length : firstFree, 0, me) // pinned tabs lead the strip
      return { ...s, tabs: rest }
    }
    case 'patch': {
      if (!s.tabs.some((t) => t.id === a.id)) return s
      let changed = false
      const tabs = s.tabs.map((t) => {
        if (t.id !== a.id) return t
        const next = { ...t, ...a.patch }
        if (next.title === t.title && next.dirty === t.dirty && next.item === t.item) return t
        changed = true
        return next
      })
      return changed ? { ...s, tabs } : s
    }
    case 'drop': {
      if (!isMainPane(a.id) && !s.tabs.some((t) => t.id === a.id)) return s
      const target = s.layout ? a.target : s.focus
      if (!target) return s
      const raw = place(s.layout, target, a.id, a.zone)
      if (raw === s.layout) return s // refused: onto itself, past the pane cap
      return show({ ...s, layout: norm(raw), focus: a.id }, a.id)
    }
    case 'ratio': return s.layout ? { ...s, layout: setRatio(s.layout, a.path, a.ratio) } : s
    case 'step': {
      if (s.tabs.length < 2 || !s.focus) return s
      const i = s.tabs.findIndex((t) => t.id === s.focus)
      return show(s, s.tabs[i < 0 ? (a.dir > 0 ? 0 : s.tabs.length - 1) : (i + a.dir + s.tabs.length) % s.tabs.length]!.id) // from a Main chat: the first or last tab
    }
    case 'nth': {
      const id = s.layout ? leaves(s.layout)[a.n - 1] : s.tabs[a.n - 1]?.id
      return id ? show(s, id) : s
    }
    case 'keep': {
      const gone = s.tabs.filter((t) => !a.keep(t)).map((t) => t.id)
      const next = gone.reduce((acc, id) => wbReducer(acc, { t: 'close', id }), s)
      const dead = a.bots ? paneIds(next).filter((id) => isMainPane(id) && !a.bots!(mainBotOf(id)!)) : []
      return dead.reduce(unshow, next)
    }
  }
}

/** The tab ids shown in panes, in reading order. */
export const shownTabs = (s: WbState): string[] => paneIds(s)
/** The tab (or, for a Main-chat pane, a stand-in `{ kind: 'main', botId }`) behind pane `id`. The stand-in is the same object each time, so memoised panes stay put. */
const mains = new Map<string, WbTab>()
export function paneTab(s: WbState, id: string | null | undefined): WbTab | undefined {
  if (!id) return undefined
  const bot = mainBotOf(id)
  if (!bot) return s.tabs.find((t) => t.id === id)
  let t = mains.get(id)
  if (!t) mains.set(id, (t = { id, kind: 'main', botId: bot, ref: bot, title: '' }))
  return t
}
export const focusedTab = (s: WbState): WbTab | undefined => paneTab(s, s.focus)
/** The last tab `botId` had focused, if it is still open. */
export const lastTabOf = (s: WbState, botId: string): WbTab | undefined => s.tabs.find((t) => t.id === s.last[botId] && t.botId === botId) ?? s.tabs.filter((t) => t.botId === botId).at(-1)

// ---- persistence: per window, in the renderer's local store ----
const KEY = 'boathouse.workbench'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** Unsaved text is the tab component's to restore; the dirty flag is not persisted. */
export function sanitizeState(raw: unknown): WbState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const seen = new Set<string>()
  const legacyIds = new Map<string, string>()
  const tabs: WbTab[] = []
  for (const v of Array.isArray(r.tabs) ? r.tabs : []) {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if (!str(o.kind) || !str(o.ref) || !str(o.botId)) continue
    const id = tabId(o.kind, o.ref, o.botId)
    if (seen.has(id)) continue
    seen.add(id)
    const legacyId = tabId(o.kind, o.ref)
    if (!legacyIds.has(legacyId)) legacyIds.set(legacyId, id)
    const t: WbTab = { id, kind: o.kind, ref: o.ref, botId: o.botId, title: typeof o.title === 'string' ? o.title : '' }
    if (o.pinned === true) t.pinned = true
    const it = o.item as Record<string, unknown> | undefined
    if (it && typeof it === 'object' && str(it.id) && str(it.type)) t.item = { type: it.type as PanelItem['type'], id: it.id, title: typeof it.title === 'string' ? it.title : '', ...(typeof it.version === 'number' ? { version: it.version } : {}), ...(str(it.kind) ? { kind: it.kind } : {}) }
    tabs.push(t)
  }
  // Panes are saved as sources ({kind:'main',botId} | {kind:'tab',tabId}); the old format's leaves are plain tab ids, which read the same way.
  const known = new Set(seen)
  const idOf = (v: unknown): string | undefined => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    const id = str(v) ? v : o.kind === 'main' && str(o.botId) ? mainPaneId(o.botId) : o.kind === 'tab' && str(o.tabId) ? o.tabId : undefined
    const migrated = id && !known.has(id) ? (legacyIds.get(id) ?? id) : id
    if (migrated && isMainPane(migrated)) known.add(migrated)
    return migrated
  }
  const readTree = (v: unknown): unknown => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if ('dir' in o) return { ...o, a: readTree(o.a), b: readTree(o.b) }
    const id = idOf(o.src ?? o.bot)
    return id ? { bot: id } : null
  }
  const tree = readTree(r.layout)
  const layout = sanitize(tree, known)
  const shown = layout ? leaves(layout) : []
  const fid = idOf(r.focus)
  const focus = fid && known.has(fid) && (!layout || shown.includes(fid)) ? fid : (shown[0] ?? tabs[0]?.id ?? null)
  const last: Record<string, string> = {}
  const lr = (r.last && typeof r.last === 'object' ? r.last : {}) as Record<string, unknown>
  for (const [bot, id] of Object.entries(lr)) {
    const migrated = str(id) && !seen.has(id) ? (legacyIds.get(id) ?? id) : id
    if (str(migrated) && tabs.some((t) => t.id === migrated && t.botId === bot)) last[bot] = migrated
  }
  return { tabs, focus, layout, last }
}

export function loadState(st: Store = localStorage): WbState {
  try { return sanitizeState(JSON.parse(st.getItem(KEY) ?? 'null')) } catch { return wbInit }
}
export function saveState(s: WbState, st: Store = localStorage): void {
  try {
    if (!s.tabs.length && !s.focus) return st.removeItem(KEY)
    const tree = (n: TileNode): unknown => ('dir' in n ? { ...n, a: tree(n.a), b: tree(n.b) } : { src: sourceOf(n.bot) })
    st.setItem(KEY, JSON.stringify({ v: 2, tabs: s.tabs.map(({ dirty: _d, ...t }) => t), focus: s.focus && sourceOf(s.focus), layout: s.layout && tree(s.layout), last: s.last }))
  } catch { /* private mode */ }
}

// ---- the store: one per window ----
let state: WbState | undefined
const subs = new Set<() => void>()
const get = (): WbState => (state ??= typeof localStorage === 'undefined' ? wbInit : loadState())
export function wbDispatch(a: WbAction): void {
  const next = wbReducer(get(), a)
  if (next === state) return
  state = next
  saveState(next)
  subs.forEach((f) => f())
}
export const wbGet = get
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))
export const useWorkbench = (): WbState => useSyncExternalStore(subscribe, get)
/** Test hook: replaces the window's state. */
export function wbReset(s: WbState = wbInit): void { state = s; subs.forEach((f) => f()) }
/** Open (or focus) a tab from anywhere: a plugin, a chat card, the Library. Select its Bot separately if the chat view is not showing (AppState.openTab does both). */
const isMainThread = (tab: OpenTab): boolean => tab.kind === 'thread' && mainOf(threadsOf(tab.botId))?.id === tab.ref
export const openTab = (tab: OpenTab, opts: { beside?: boolean; focus?: boolean } = {}): void => wbDispatch({ t: 'open', tab, ...opts, ...(isMainThread(tab) ? { absorbMain: true } : {}) })
/** Show a Bot's Main chat as a bare pane (no tab): a question from a page tab, a rail drag. A rail click opens its tab instead (lib/mainChat openMain). */
export const showMain = (botId: string, opts: { beside?: boolean } = {}): void => wbDispatch({ t: 'main', botId, ...opts })
/** A picked choice replaces the blank tab `id` in place. */
export const replaceTab = (id: string, tab: OpenTab): void => {
  wbDispatch({ t: 'replace', id, tab })
}

/** A viewer item as a tab: canvases and docs are 'canvas' tabs, files and attachments 'file' tabs. Meetings, code logs and UI cards stay in the side pane (null). */
export function itemTab(item: PanelItem, botId: string): OpenTab | null {
  const kind = item.type === 'canvas' || item.type === 'doc' ? 'canvas' : item.type === 'file' || item.type === 'attachment' ? 'file' : null
  return kind ? { kind, ref: `${item.type}:${item.id}`, botId, title: item.title, item } : null
}
/** The file or canvas this Bot's owner has on screen (a pane's tab, else the focused one): sent with each message as "viewing X". */
export function viewingItem(s: WbState, botId: string): PanelItem | null {
  const ids = shownTabs(s)
  const t = ids.map((id) => s.tabs.find((x) => x.id === id)).find((x) => x?.botId === botId && x.item)
  return t?.item ?? null
}

/** Bots whose tab changes were made by closing a thread: the server's "open thread" moves, but no tab should open for it. */
const quiet = new Map<string, number>()
export const quietFor = (botId: string, ms = 1200): void => void quiet.set(botId, Date.now() + ms)
export const isQuiet = (botId: string): boolean => (quiet.get(botId) ?? 0) > Date.now()
