import { SEARCH_ENGINES, type OwnerSite, type SearchEngineId } from '@boathouse/protocol'
import type { OPage } from './openBox'
import { searchUrl } from '../../../shared/webUrl'

/** The Browser tab's address-bar dropdown: Chrome-style, local data only (no network suggestions). Pure; the component is components/WebTab.tsx. */
export type AddrRow =
  | { k: 'site'; s: OwnerSite }
  | { k: 'tab'; p: OPage }
  | { k: 'search'; text: string; label: string; url: string }
export const ADDR_ROWS = 8
const TABS = 2

export const engineLabel = (id?: SearchEngineId): string => (SEARCH_ENGINES.find((e) => e.id === id) ?? SEARCH_ENGINES[1]).label

/** At most `ADDR_ROWS` rows: history and bookmarks (already ranked by main), then open Browser tabs ("Switch to tab"), then the search row. Nothing for empty text. */
export function addrRows(text: string, owner: OwnerSite[], pages: OPage[], currentTab: string, engine?: SearchEngineId): AddrRow[] {
  const q = text.trim()
  if (!q) return []
  const lq = q.toLowerCase()
  const tabs = pages.filter((p) => p.kind === 'web' && p.tabId !== currentTab && `${p.title}\n${p.url}`.toLowerCase().includes(lq)).slice(0, TABS)
  const sites = owner.slice(0, ADDR_ROWS - 1 - tabs.length)
  return [...sites.map((s): AddrRow => ({ k: 'site', s })), ...tabs.map((p): AddrRow => ({ k: 'tab', p })), { k: 'search', text: q, label: `Search ${engineLabel(engine)} for “${q}”`, url: searchUrl(q, engine) }]
}

/** Arrow and Tab movement through the rows: -1 is "none highlighted" (Enter submits the typed text). Wraps through none, like Chrome. */
export const stepRow = (idx: number, n: number, dir: 1 | -1): number => (n === 0 ? -1 : ((idx + dir + 1 + n + 1) % (n + 1)) - 1)

/** The suffix to select after what was typed, or '' when the completion does not extend the typed text (case aside). */
export const suffixOf = (typed: string, inline?: string): string => (inline && inline.length > typed.length && inline.toLowerCase().startsWith(typed.toLowerCase()) ? inline.slice(typed.length) : '')
