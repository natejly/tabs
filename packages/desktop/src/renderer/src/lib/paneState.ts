import type { PanelItem } from './panel'

/** What the Bot panel remembers per Bot/crew across close/reopen and restarts. */
export interface PaneState { tab?: string; doc?: PanelItem; full?: boolean; scroll?: number; open?: string[]; w?: number }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const DOC_TYPES = ['canvas', 'doc', 'file', 'attachment', 'ui']
/** Widest ⌘I panel: everything but a 360 px chat column. */
export const rightPaneMax = (inner: number, min = 260): number => Math.max(min, inner - 360)
const key = (id: string) => `boathouse.pane:${id}`
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0

/** Drop anything unknown or mistyped; never throws. */
export function sanitize(raw: unknown): PaneState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: PaneState = {}
  if (str(r.tab)) out.tab = r.tab
  const d = r.doc as Record<string, unknown> | undefined
  if (d && typeof d === 'object' && str(d.id) && str(d.type) && DOC_TYPES.includes(d.type)) {
    out.doc = { type: d.type as PanelItem['type'], id: d.id, title: typeof d.title === 'string' ? d.title : '' }
    if (typeof d.version === 'number') out.doc.version = d.version
    if (str(d.kind)) out.doc.kind = d.kind
    if (r.full === true) out.full = true
  }
  if (typeof r.scroll === 'number' && r.scroll > 0) out.scroll = r.scroll
  if (typeof r.w === 'number' && r.w > 0) out.w = Math.round(r.w)
  if (Array.isArray(r.open)) out.open = r.open.filter((x): x is string => typeof x === 'string')
  return out
}

export function loadPaneState(id: string, st: Store = localStorage): PaneState {
  try { return sanitize(JSON.parse(st.getItem(key(id)) ?? 'null')) } catch { return {} }
}
export function savePaneState(id: string, s: PaneState, st: Store = localStorage): void {
  try { st.setItem(key(id), JSON.stringify(sanitize(s))) } catch { /* private mode */ }
}
export function clearPaneState(id: string, st: Store = localStorage): void {
  try { st.removeItem(key(id)) } catch { /* private mode */ }
}
