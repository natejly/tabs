import type { PaneTab } from './commands'
// Side-panel tab state. Pure so it's unit-tested; the app context keeps one per Bot so tabs survive leaving the chat view.
/** `kind` (files and attachments): the file's kind, when the opener knows it; the Viewer asks the server otherwise. */
export type PanelItem = { type: 'canvas' | 'doc' | 'file' | 'attachment' | 'meeting' | 'code' | 'ui'; id: string; title: string; version?: number; kind?: string; /** The version the owner is looking at while hand-editing (older than `version` once the Bot wrote). */ seen?: number }
export interface PanelState { tabs: PanelItem[]; active: string | null; suppressed: boolean }
export type PanelAction =
  | { t: 'open'; item: PanelItem }
  | { t: 'artifact'; item: PanelItem }
  | { t: 'close'; id?: string }
  | { t: 'ownerMessage' }
  | { t: 'updated'; id: string; version: number }
  | { t: 'deleted'; id: string }
  | { t: 'seen'; id: string; version?: number }

export const MAX_TABS = 5
export const panelInit: PanelState = { tabs: [], active: null, suppressed: false }
export const tabKey = (i: Pick<PanelItem, 'type' | 'id'>) => `${i.type}:${i.id}`

/** Right side panel: hidden until `open`. One of a Claude Code session, a file preview, or live activity. */
export function sideView(open: boolean, tabs: PanelItem[], active: string | null): 'code' | 'file' | 'live' | null {
  if (!open) return null
  const tab = tabs.find((t) => tabKey(t) === active) ?? tabs.at(-1)
  if (!tab) return 'live'
  return tab.type === 'code' ? 'code' : 'file'
}

/** Closing the last viewer that covered the Bot panel returns to that panel's tab. Null keeps the side (the live tool view). */
export function restorePaneTab(paneWasOpen: boolean, tab: string | null | undefined): string | null {
  if (!paneWasOpen) return null
  return tab || 'Library'
}

/** Whether the Bot panel was open before the viewer: kept while a viewer is already showing, so a Bot edit or a second tab can't forget it. */
export const paneWasOpenAfterReveal = (paneOpen: boolean, sideOpen: boolean, was: boolean): boolean => paneOpen || (sideOpen && was)

/** Open the viewer after the first snapshot when a tab is added, or the active tab is replaced (notes take the meeting tab's place). A close must not pop it back open. */
export function sideReveal(prev: { n: number; active: string | null }, next: { n: number; active: string | null }, first: boolean): boolean {
  if (first) return false
  if (next.n > prev.n) return true
  return next.n >= prev.n && !!next.active && next.active !== prev.active
}

function focus(s: PanelState, item: PanelItem): PanelState {
  const k = tabKey(item)
  if (s.tabs.some((t) => tabKey(t) === k)) {
    return { ...s, active: k, tabs: s.tabs.map((t) => (tabKey(t) === k ? { ...t, title: item.title, version: item.version ?? t.version } : t)) }
  }
  let tabs = [...s.tabs, item]
  if (tabs.length > MAX_TABS) {
    const old = s.tabs.find((t) => tabKey(t) !== s.active) ?? s.tabs[0]!
    tabs = tabs.filter((t) => t !== old)
  }
  return { ...s, tabs, active: k }
}

function drop(s: PanelState, keep: (t: PanelItem) => boolean, suppress: boolean): PanelState {
  const tabs = s.tabs.filter(keep)
  if (tabs.length === s.tabs.length) return s
  let active = s.active
  if (!active || !tabs.some((t) => tabKey(t) === active)) {
    const at = s.tabs.findIndex((t) => tabKey(t) === active)
    active = tabs.length ? tabKey(tabs[Math.max(0, Math.min(at - 1, tabs.length - 1))]!) : null
  }
  return { tabs, active, suppressed: s.suppressed || (suppress && tabs.length === 0) }
}

export function panelReducer(s: PanelState, a: PanelAction): PanelState {
  switch (a.t) {
    case 'open': return focus({ ...s, suppressed: false }, a.item)
    case 'artifact': return s.suppressed ? s : focus(s, a.item)
    case 'close': return drop(s, a.id ? (t) => tabKey(t) !== a.id : () => false, true)
    case 'ownerMessage': return s.suppressed ? { ...s, suppressed: false } : s
    case 'updated': {
      if (!s.tabs.some((t) => t.id === a.id)) return s
      return { ...s, tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, version: a.version } : t)) }
    }
    case 'seen': return { ...s, tabs: s.tabs.map((t) => (t.id === a.id ? { ...t, seen: a.version } : t)) }
    case 'deleted': return drop(s, (t) => t.id !== a.id, false)
  }
}

/** One PanelState per Bot. `agentId` omitted = broadcast (canvas SSE updated/deleted). */
export type PanelsState = Record<string, PanelState>
export function panelsReducer(s: PanelsState, m: { agentId?: string; a: PanelAction }): PanelsState {
  const ids = m.agentId ? [m.agentId] : Object.keys(s)
  let out = s
  for (const id of ids) {
    const cur = s[id] ?? panelInit
    const next = panelReducer(cur, m.a)
    if (next !== cur) out = { ...out, [id]: next }
  }
  return out
}

/** Chat's right side: the viewer/live `side` and the Bot `pane` (+ its tab request). Both true only after a /details-style open over a viewer; the viewer wins until it closes. */
export interface PaneReq { tab: PaneTab; focus?: string; doc?: PanelItem; n: number }
export interface RightState { side: boolean; pane: boolean; req: PaneReq | null }
export const rightInit: RightState = { side: false, pane: false, req: null }
export type RightAction =
  | { t: 'toggle' }
  | { t: 'openPane'; req: Omit<PaneReq, 'n'>; keepSide?: boolean }
  | { t: 'showSide' }
  | { t: 'closeSide' }
  | { t: 'closePane' }

export function rightReducer(s: RightState, a: RightAction): RightState {
  switch (a.t) {
    case 'toggle': return { side: false, pane: !s.pane, req: null }
    case 'openPane': return { side: a.keepSide ? s.side : false, pane: true, req: { ...a.req, n: (s.req?.n ?? 0) + 1 } }
    case 'showSide': return { ...s, pane: false, side: true }
    case 'closeSide': return { ...s, side: false }
    case 'closePane': return { ...s, pane: false }
  }
}
