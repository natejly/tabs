import { SEARCH_ENGINES, type OwnerSite, type SearchEngineId } from '@boathouse/protocol'
import { searchUrl, webTarget } from '../../../shared/webUrl'

/**
 * The web tab's address drop-down (Chrome's omnibox): what to list for the text in the field and which row the field completes inline.
 * Pure: the hook in components/AddressSuggest.tsx gathers the inputs. History and bookmarks arrive already ranked by desktop main (the owner's own tabs only);
 * open tabs and pinned sites are matched here.
 */
export type OmniKind = 'tab' | 'pin' | 'site' | 'go' | 'search' | 'suggest'
export interface OmniRow {
  id: string
  kind: OmniKind
  label: string
  /** The line under (or beside) the label: the address, or what the row does. */
  sub: string
  /** Where Enter goes (the search page for a search row). */
  url: string
  /** A history row (not a bookmark): Shift+Delete forgets it. */
  forget?: boolean
  tabId?: string
  pinId?: string
}
export interface OmniTab { id: string; title: string; url: string }
export interface OmniPin { id: string; name?: string; title: string; url: string; home: string }
export interface OmniInput {
  /** What is in the field. */
  text: string
  /** The page on show: untouched text (or none) means nothing was typed. */
  page: string
  tabs: OmniTab[]
  pins: OmniPin[]
  /** Ranked history and bookmarks for `text`. */
  sites: OwnerSite[]
  top: OwnerSite[]
  recent: OwnerSite[]
  engine?: SearchEngineId
  /** The search engine's own suggestions for `text` (Settings > Search suggestions), already limited to this text. */
  suggestions?: string[]
}
export interface Omni { rows: OmniRow[]; /** The whole field text with the completion appended (the typed part kept as typed), when a row's address extends it. */ inline?: string }

export const MAX_ROWS = 8
const MAX_TABS = 3, MAX_PINS = 3
/** An address without its scheme, "www." or trailing slash, lower case: two spellings of one page share it. */
export const addrKey = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase()
const hostOf = (u: string): string => { try { return new URL(u).host.replace(/^www\./, '') } catch { return u } }
export const engineLabel = (engine?: SearchEngineId): string => (SEARCH_ENGINES.find((e) => e.id === engine && e.id !== 'custom') ?? (engine === 'custom' ? { label: 'Your search engine' } : SEARCH_ENGINES[1])).label

/** What Enter (or a click) does with the address: the same tab, a new foreground tab (⌘ or ⌥), a background tab (⌘⇧ or ⌥⇧), a new window (⇧), or the ".com" completion (Ctrl). */
export type OmniOpen = 'same' | 'tab' | 'background' | 'window' | 'com'
export const omniOpen = (e: { metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; ctrlKey?: boolean }): OmniOpen =>
  e.ctrlKey ? 'com' : e.metaKey || e.altKey ? (e.shiftKey ? 'background' : 'tab') : e.shiftKey ? 'window' : 'same'
/** Chrome's Ctrl+Enter: a lone word becomes www.<word>.com; anything else is left as typed. */
export const dotCom = (text: string): string => { const t = text.trim(); return /^[a-z0-9-]+$/i.test(t) ? `www.${t}.com` : t }

/** Splits `s` around the first case-insensitive occurrence of the typed text, for Chrome's bold typed match: [before, match, after] (match is empty when there is none). */
export const matchSplit = (s: string, q: string): [string, string, string] => {
  const t = q.trim(), i = t ? s.toLowerCase().indexOf(t.toLowerCase()) : -1
  return i < 0 ? [s, '', ''] : [s.slice(0, i), s.slice(i, i + t.length), s.slice(i + t.length)]
}

/** How well a tab or pin answers typed text: address start, then address anywhere, then a title word, then the title anywhere. 0 = no. */
export function textScore(q: string, url: string, title: string): number {
  const t = addrKey(q), low = q.trim().toLowerCase()
  if (!t) return 0
  const key = addrKey(url), host = key.split(/[/?#]/)[0]!, name = title.toLowerCase()
  return host.startsWith(t) ? 5 : key.startsWith(t) ? 4 : name.split(/\s+/).some((w) => w.startsWith(low)) ? 3 : key.includes(t) ? 2 : name.includes(low) ? 1 : 0
}

/**
 * The text with the part of `url` it does not yet spell appended, or undefined when `url` does not start with it. Text with no path yet completes to the host
 * (Chrome's "gith" to "github.com": Enter then goes to the site, not to a deep page of it); text with a path completes the whole address. Nothing for text with a space
 * or one that already is the whole address.
 */
export function completion(text: string, url: string): string | undefined {
  const t = text.replace(/^https?:\/\//i, '').replace(/^www\./i, '')
  if (!t || /\s/.test(text)) return undefined
  const k = addrKey(url), target = t.includes('/') ? k : k.split(/[/?#]/)[0]!
  return target.startsWith(t.toLowerCase()) && target.length > t.length ? text + target.slice(t.length) : undefined
}

const siteRow = (s: OwnerSite): OmniRow => ({ id: `site:${addrKey(s.url)}`, kind: 'site', label: s.title || hostOf(s.url), sub: hostOf(s.url) + (new URL(s.url).pathname === '/' ? '' : new URL(s.url).pathname), url: s.url, ...(s.kind === 'visited' ? { forget: true } : {}) })
const tabRow = (t: OmniTab): OmniRow => ({ id: `tab:${t.id}`, kind: 'tab', label: t.title || hostOf(t.url), sub: hostOf(t.url), url: t.url, tabId: t.id })
const pinRow = (p: OmniPin): OmniRow => ({ id: `pin:${p.id}`, kind: 'pin', label: p.name || p.title || hostOf(p.url), sub: hostOf(p.url), url: p.url, pinId: p.id })
const validSite = (s: OwnerSite): boolean => { try { return /^https?:$/.test(new URL(s.url).protocol) } catch { return false } }
/** Keeps the first row of each address (a tab or pin beats its own history row), capped. */
const dedupe = (rows: OmniRow[], max = MAX_ROWS): OmniRow[] => {
  const seen = new Set<string>()
  return rows.filter((r) => r.kind === 'search' || (!seen.has(addrKey(r.url)) && !!seen.add(addrKey(r.url)))).slice(0, max)
}

export function buildOmni(i: OmniInput): Omni {
  const q = i.text.trim()
  const untouched = !q || i.text === i.page
  const tabs = i.tabs.filter((t) => t.url)
  if (untouched) {
    // Before typing: where the owner is likely to go next. Open tabs and pins first (a switch is free), then most visited, then recent.
    const rows = dedupe([
      ...tabs.slice(0, MAX_TABS).map(tabRow),
      ...i.pins.slice(0, MAX_PINS).map(pinRow),
      ...i.top.filter(validSite).map(siteRow),
      ...i.recent.filter(validSite).map(siteRow),
    ].filter((r) => addrKey(r.url) !== addrKey(i.page)))
    return { rows }
  }
  const scored = <T,>(list: T[], of: (x: T) => [string, string], cap: number): T[] => list.map((x) => ({ x, s: textScore(q, ...of(x)) })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s).slice(0, cap).map((r) => r.x)
  const mt = scored(tabs, (t) => [t.url, t.title], MAX_TABS).map(tabRow)
  const mp = scored(i.pins, (p) => [p.url, p.name || p.title], MAX_PINS).map(pinRow)
  const ms = i.sites.filter(validSite).map(siteRow)
  const t = webTarget(q, i.engine)
  const sq = q.startsWith('?') ? q.slice(1).trim() : q // a leading ? forces a search; the search is for what follows it
  const search: OmniRow = { id: 'search', kind: 'search', label: sq || q, sub: `${engineLabel(i.engine)} Search`, url: searchUrl(sq || q, i.engine) }
  const asked: OmniRow[] = (i.suggestions ?? []).filter((s) => s.toLowerCase() !== sq.toLowerCase()).slice(0, 4).map((s) => ({ id: `suggest:${s}`, kind: 'suggest' as const, label: s, sub: 'Search', url: searchUrl(s, i.engine) }))
  const body = dedupe([...mp, ...mt, ...ms], MAX_ROWS - 1)
  // Row 0 is what Enter does: the first row whose address the text completes, else the address typed, else a search.
  const hit = body.find((r) => completion(i.text, r.url))
  if (hit) {
    const inline = completion(i.text, hit.url)!
    const to = webTarget(inline, i.engine)!.url
    const first = body.find((r) => addrKey(r.url) === addrKey(to)) ?? { id: 'go', kind: 'go' as const, label: inline, sub: 'Go to address', url: to }
    return { rows: [first, ...body.filter((r) => r !== first), search], inline }
  }
  if (t && !t.search) return { rows: [{ id: 'go', kind: 'go', label: q, sub: 'Go to address', url: t.url }, ...body.filter((r) => addrKey(r.url) !== addrKey(t.url)), search] }
  return { rows: [search, ...asked, ...body].slice(0, MAX_ROWS) }
}
