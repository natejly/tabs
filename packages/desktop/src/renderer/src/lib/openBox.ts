import type { OwnerSite, SearchEngineId } from '@boathouse/protocol'
import { webLabel, webTarget } from '../../../shared/webUrl'
import { textScore } from './omnibox'
import { itemFor, type OpenItem, type StageItem } from './stage'
import type { PanelItem } from './panel'

/**
 * The Open box (⌘T): what it offers and what each row does. Pure (the UI is components/OpenBox.tsx).
 * Empty text: three actions, then the owner's Chrome favorites and recent pages (nothing there until something is imported).
 * Typed text: what Enter does first (go to the address, or search), then open pages to switch to, history and bookmarks, and Library files.
 */
export type BoxAct =
  | { do: 'web'; url?: string }
  | { do: 'files' }
  | { do: 'library' }
  | { do: 'switch'; id: string }
  | { do: 'item'; item: OpenItem }
export interface BoxRow { id: string; group: 'Open' | 'Favorites' | 'Recent' | 'Pages open' | 'History' | 'Files'; label: string; sub?: string; url?: string; act: BoxAct }

/** A browser page that is open on the Stage: the owner's browser (`web`) or a Bot's own browser (`browser`, the Bot drives it). */
export interface OPage { tabId: string; kind: 'web' | 'browser'; ref: string; botId: string; title: string; host: string; url: string; driven: boolean }
const hostOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }
/** The open browser pages, from the Stage's items. `urlOf` is webTab.webUrlOf (a page's ref is an id, its address lives in a store). Blank pages are not pages yet. */
export function pagesOf(items: StageItem[], urlOf: (ref: string) => string): OPage[] {
  return items.flatMap((t): OPage[] => {
    if (t.kind === 'web') { const url = urlOf(t.ref); const host = hostOf(url); return url ? [{ tabId: t.id, kind: 'web', ref: t.ref, botId: t.botId, title: t.title && t.title !== 'New page' ? t.title : host || url, host, url, driven: false }] : [] }
    if (t.kind === 'browser') { const url = /^https?:\/\//i.test(t.ref) ? t.ref : ''; const host = hostOf(url); return [{ tabId: t.id, kind: 'browser', ref: t.ref, botId: t.botId, title: t.title && t.title !== 'Browser' ? t.title : host, host, url, driven: true }] }
    return []
  })
}

export interface LibFile { item: PanelItem; botId: string; updatedAt: number }
export interface BoxSource {
  /** Bookmarks and visited pages matched to the typed text by desktop main. */
  sites: OwnerSite[]
  home: { favorites: OwnerSite[]; recent: OwnerSite[] }
  pages: OPage[]
  files: LibFile[]
  engine?: SearchEngineId
  /** The file picker row ("Open a file…") was chosen: list files instead of the actions. */
  fileMode?: boolean
}
export interface BoxModel { actions: BoxRow[]; favorites: BoxRow[]; recent: BoxRow[]; results: BoxRow[]; all: BoxRow[] }

const ACTIONS: BoxRow[] = [
  { id: 'new', group: 'Open', label: 'New browser page', sub: 'A blank page', act: { do: 'web' } },
  { id: 'file', group: 'Open', label: 'Open a file…', sub: 'Your Library files', act: { do: 'files' } },
  { id: 'lib', group: 'Open', label: 'From Library', sub: 'Browse everything', act: { do: 'library' } },
]
const siteRow = (s: OwnerSite, group: BoxRow['group'], i: number): BoxRow => ({ id: `${group}-${i}-${s.url}`, group, label: s.title || webLabel(s.url), sub: webLabel(s.url), url: s.url, act: { do: 'web', url: s.url } })
const fileRow = (f: LibFile): BoxRow => ({ id: `file-${f.item.type}-${f.item.id}`, group: 'Files', label: f.item.title, sub: f.item.type === 'canvas' ? 'Canvas' : 'File', act: { do: 'item', item: itemFor(f.item, f.botId) } })

export function boxModel(query: string, src: BoxSource): BoxModel {
  const q = query.trim()
  if (src.fileMode) { // "Open a file…": only files, newest first, narrowed by what is typed
    const results = src.files.filter((f) => !q || textScore(q, f.item.title) > 0).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12).map(fileRow)
    return { actions: [], favorites: [], recent: [], results, all: results }
  }
  if (!q) {
    const favorites = src.home.favorites.map((s, i) => siteRow(s, 'Favorites', i))
    const recent = src.home.recent.map((s, i) => siteRow(s, 'Recent', i))
    return { actions: ACTIONS, favorites, recent, results: [], all: [...ACTIONS, ...favorites, ...recent] }
  }
  const target = webTarget(q, src.engine)
  const top: BoxRow[] = target ? [{ id: 'go', group: 'Open', label: target.search ? `Search for “${q}”` : `Go to ${webLabel(target.url)}`, sub: target.search ? 'Web search' : target.url, url: target.search ? undefined : target.url, act: { do: 'web', url: target.url } }] : []
  const lq = q.toLowerCase()
  const pages = src.pages.filter((p) => `${p.title}\n${p.url}`.toLowerCase().includes(lq)).slice(0, 3)
    .map((p): BoxRow => ({ id: `page-${p.tabId}`, group: 'Pages open', label: p.title || p.host, sub: p.driven ? `${p.host} · a Bot is driving` : p.host, url: p.url, act: { do: 'switch', id: p.tabId } }))
  const sites = src.sites.slice(0, 5).map((s, i) => siteRow(s, 'History', i))
  const files = src.files.map((f) => ({ f, s: textScore(q, f.item.title) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.f.updatedAt - a.f.updatedAt).slice(0, 4).map((x) => fileRow(x.f))
  const results = [...top, ...pages, ...sites, ...files]
  return { actions: [], favorites: [], recent: [], results, all: results }
}
