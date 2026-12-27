import { STAGE_OPEN_KINDS, STAGE_OPEN_PANELS, type StageOpen } from '@boathouse/protocol'
import type { OpenItem } from '../../lib/stage'

/** The Stage item for an agent's request, or null for a shape this app does not open. */
export function itemOfOpen(o: StageOpen): OpenItem | null {
  if (!o || !STAGE_OPEN_KINDS.includes(o.kind) || typeof o.ref !== 'string' || !o.ref || typeof o.agentId !== 'string') return null
  if (o.kind === 'find' || o.kind === 'layout' || o.kind === 'close' || o.kind === 'list' || o.kind === 'web') return null // these move what is there, or need the app's own tab (surfaces.tsx)
  if (o.kind === 'pane' && !(STAGE_OPEN_PANELS as readonly string[]).includes(o.ref)) return null
  if ((o.kind === 'file' || o.kind === 'canvas') && !o.item) return null
  return { kind: o.kind, ref: o.ref, botId: o.agentId, title: o.title, ...(o.item ? { item: o.item } : {}) }
}

/** In front only when the owner is looking at that Bot and not typing in a tab; otherwise it waits in the strip with its dot. */
export const inFront = (o: { mine: boolean; chatView: boolean; typingInStage: boolean }): boolean => o.mine && o.chatView && !o.typingInStage

/** The open tab an agent means by `words`: one of its own strip whose title or address has them all, the most recently used first. */
export function findOpen<T extends { id: string; botId: string; title: string }>(items: readonly T[], agentId: string | null, words: string, mru: readonly string[], urlOf: (i: T) => string): T | undefined {
  const w = words.toLowerCase().split(/\s+/).filter(Boolean), age = (i: T) => { const n = mru.indexOf(i.id); return n < 0 ? mru.length : n }
  if (!w.length) return undefined
  return items.filter((i) => (agentId === null || i.botId === agentId) && w.every((x) => `${i.title} ${urlOf(i)}`.toLowerCase().includes(x))).sort((a, b) => age(a) - age(b))[0]
}

interface SessionTabLike { id: string; kind: string; ref: string; botId: string }
/**
 * The tabs a coding session's agent may see, focus and close: the ones it opened (`opened`) and whatever sits in a split with its own tab. Never that tab and never the owner's other tabs
 * (not even the owner's own views of this session): this is the only gate, the server cannot see tabs.
 */
export function sessionTabs<T extends SessionTabLike>(st: { items: readonly T[]; split: { ids: readonly (string | null)[] } | null }, sid: string, opened: ReadonlySet<string>): T[] {
  const own = st.items.find((i) => i.kind === 'code' && i.ref === sid)
  const group = own && st.split?.ids.includes(own.id) ? st.split.ids : []
  return st.items.filter((i) => !(i.kind === 'code' && i.ref === sid) && (opened.has(i.id) || group.includes(i.id)))
}
/** The one of `tabs` that `ref` names: its exact id (a browser tab's is listed without its query, showtab/tabs.ts), else the words in its title or address. */
export const pickSessionTab = <T extends SessionTabLike & { title: string }>(tabs: readonly T[], ref: string, mru: readonly string[], urlOf: (i: T) => string): T | undefined =>
  tabs.find((i) => i.id === ref || (i.kind === 'browser' && i.id.replace(/[?#].*/s, '') === ref)) ?? findOpen(tabs, null, ref, mru, urlOf)

/**
 * Where a session's own request goes: `beside` its tab (on screen, so the owner keeps typing to it), `front` (the session has no tab of its own: the plain rule), or `back` (into the strip with a toast).
 * `typing` = the keyboard is somewhere a split would take away: any field or page other than the session's message box.
 */
export const placeFor = (o: { mine: boolean; chatView: boolean; hasTab: boolean; onScreen: boolean; roomBeside: boolean; typing: boolean }): 'beside' | 'front' | 'back' => {
  if (!o.mine || !o.chatView || o.typing) return 'back'
  if (!o.hasTab) return 'front'
  return o.onScreen && o.roomBeside ? 'beside' : 'back'
}
