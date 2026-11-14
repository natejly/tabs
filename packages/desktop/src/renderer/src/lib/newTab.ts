import type { SearchEngineId } from '@boathouse/protocol'
import { previewLabel } from '../../../shared/previewUrl'
import { buildRows, classifyUrl, parseQuery, statusWord, textScore, type Row, type Source } from './omnibox'
import { webTarget } from '../../../shared/webUrl'
import { formatRelative } from './format'
import { itemTab, openTab, type OpenTab, type WbTab } from './workbench'

/**
 * The blank "New tab" page: what it offers and what each choice does. Pure (the UI is components/NewTab.tsx).
 * Typed text goes through the ⌘N matcher (lib/omnibox.ts buildRows); empty text shows the fixed sections.
 * A pick replaces the blank tab in place (replaceTab), except a new thread, which is made first (WorkTabs.newThread).
 */
export type Act =
  /** `message` is sent; `prefill` is only put in the composer for the owner to finish. */
  | { do: 'thread'; botId: string; message?: string; prefill?: string }
  | { do: 'open'; tab: OpenTab }
  /** An archived thread: brought back first (lib/mainChat restoreThread), then opened. */
  | { do: 'restore'; tab: OpenTab }
  /** A Bot's Main chat (the secondary action on a Bot card). */
  | { do: 'main'; botId: string }
  /** A Browser tab: made when picked (it needs its own id), blank when `url` is absent. */
  | { do: 'web'; botId: string; url?: string }
  | { do: 'external'; url: string }
  | { do: 'library' }
  | { do: 'debate'; botId: string }
  /** The Preview tile: shows its localhost field. */
  | { do: 'previewField' }
  /** The Canvas tile: shows recent canvases and a "New canvas" action. */
  | { do: 'canvases' }
export type Kind = 'bot' | 'thread' | 'file' | 'canvas' | 'page' | 'link' | 'tile'
export type Column = 'continue' | 'start'
export interface Choice {
  column: Column; group: string; kind: Kind; label: string; sub?: string; botId?: string
  /** Plain status word (threads, Bots): Ready / Thinking / Working / Needs you. */
  status?: string
  /** Right-hand word on the row when it is not selected ("2h ago"). */
  when?: string
  /** Shown on the selected row: "↵ Open". */
  verb: string
  act: Act
  /** Bot cards: the Main chat action. */
  main?: Act
}
export const GROUP = { threads: 'Threads', files: 'Files and canvases', pages: 'Open pages', bots: 'Chat with a Bot', make: 'Open or make' } as const

let n = 0
/** A blank tab for `botId`, focused. Each one is its own tab (unique ref). */
export const openNewTab = (botId: string): void => openTab({ kind: 'new', ref: `${Date.now().toString(36)}${n++}`, botId, title: 'New tab' })

/** A browser page that is open in a tab: the owner's Browser tab (`web`) or a Bot's own browser (`browser`, the Bot drives it). */
export interface OPage { tabId: string; kind: 'web' | 'browser'; ref: string; botId: string; title: string; host: string; url: string; driven: boolean }
const hostOf = (url: string): string => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }
const urlKey = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase()

/** The open browser tabs, from the workbench tab list. `urlOf` is webTab.webUrlOf (a Browser tab's ref is an id, its address lives in a store). Blank Browser tabs are not pages yet. */
export function pagesOf(tabs: WbTab[], urlOf: (ref: string) => string): OPage[] {
  return tabs.flatMap((t): OPage[] => {
    if (t.kind === 'web') { const url = urlOf(t.ref); const host = hostOf(url); return url ? [{ tabId: t.id, kind: 'web', ref: t.ref, botId: t.botId, title: t.title && t.title !== 'New tab' ? t.title : host || url, host, url, driven: false }] : [] }
    if (t.kind === 'browser') { const url = /^https?:\/\//i.test(t.ref) ? t.ref : ''; const host = hostOf(url); return [{ tabId: t.id, kind: 'browser', ref: t.ref, botId: t.botId, title: t.title && t.title !== 'Browser' ? t.title : host, host, url, driven: true }] }
    return []
  })
}

export interface NewTabSource extends Source {
  pages: OPage[]
  /** Thread id -> Ready / Thinking / Working / Needs you. */
  words: Record<string, string>
  /** The Debate dialog exists. */
  debate?: boolean
  /** Search engine for "Search the web" (Settings). */
  searchEngine?: SearchEngineId
  /** The "Archived (n)" link was followed: Continue lists archived threads only. */
  archivedOnly?: boolean
}
export interface Model { cont: Choice[]; start: Choice[]; /** Arrow-key order: Continue, then Start. */ all: Choice[]; /** Index in `all` of the pre-selected choice. */ best: number; archived: number }

const botName = (src: Source, id: string) => src.bots.find((b) => b.id === id)?.name ?? ''
const SEP = ' · '

function pageChoice(p: OPage, src: Source): Choice {
  const by = botName(src, p.botId)
  return { column: 'continue', group: GROUP.pages, kind: 'page', label: p.title || p.host || 'Page', sub: [p.host, p.driven ? `${by} is driving` : ''].filter(Boolean).join(SEP), botId: p.botId, verb: 'Switch', act: { do: 'open', tab: { id: p.tabId, kind: p.kind, ref: p.ref, botId: p.botId, title: p.title } } }
}

function fromRow(r: Row, src: NewTabSource): Choice | null {
  const start = { column: 'start', group: GROUP.make } as const
  switch (r.k) {
    case 'bot': return { ...start, group: GROUP.bots, kind: 'bot', label: r.bot.name, sub: r.bot.role, status: statusWord(r.bot.status), botId: r.bot.id, verb: r.message ? 'Send' : 'New thread', act: { do: 'thread', botId: r.bot.id, message: r.message || undefined }, main: { do: 'main', botId: r.bot.id } }
    case 'thread': {
      const tab = { kind: 'thread', ref: r.t.id, botId: r.t.botId, title: r.t.title }
      return { column: 'continue', group: GROUP.threads, kind: 'thread', label: r.t.title || 'New thread', sub: [botName(src, r.t.botId), r.t.archived ? 'Archived' : ''].filter(Boolean).join(SEP), status: r.t.archived ? undefined : src.words[r.t.id], when: r.t.archived ? formatRelative(r.t.lastActivityAt, src.now) : undefined, botId: r.t.botId, verb: r.t.archived ? 'Restore' : 'Open', act: r.t.archived ? { do: 'restore', tab } : { do: 'open', tab } }
    }
    case 'item': { const tab = itemTab(r.i.item, r.i.botId); return tab ? { column: 'continue', group: GROUP.files, kind: r.i.kind, label: r.i.item.title, sub: `${r.i.kind === 'canvas' ? 'Canvas' : 'File'}${SEP}${botName(src, r.i.botId)}`, when: formatRelative(r.i.updatedAt, src.now), botId: r.i.botId, verb: 'Open', act: { do: 'open', tab } } : null }
    case 'preview': return r.botId ? { ...start, kind: 'link', label: `Open preview: ${previewLabel(r.url)}`, botId: r.botId, verb: 'Preview', act: { do: 'open', tab: { kind: 'preview', ref: r.url, botId: r.botId, title: previewLabel(r.url) } } } : null
    case 'web': return { ...start, kind: 'link', label: 'Open in Browser', sub: r.url, botId: r.botId, verb: 'Browser', act: { do: 'web', botId: r.botId, url: r.url } }
    case 'browser': return { ...start, kind: 'link', label: `Open in ${botName(src, r.botId)}'s browser`, sub: r.url, botId: r.botId, verb: 'Bot browser', act: { do: 'open', tab: { kind: 'browser', ref: r.url, botId: r.botId, title: previewLabel(r.url) } } }
    case 'external': return { ...start, kind: 'link', label: 'Open in your browser', sub: r.url, verb: 'Default browser', act: { do: 'external', url: r.url } }
    default: return null // 'new' and 'ask' belong to the ⌘N box
  }
}

/** The fixed Start tiles. Browser needs the `web` tab kind; Debate needs its dialog. */
function tiles(src: NewTabSource): Choice[] {
  const fb = src.focusBot ?? src.bots[0]
  const t = (label: string, sub: string, verb: string, act: Act): Choice => ({ column: 'start', group: GROUP.make, kind: 'tile', label, sub, botId: fb?.id, verb, act })
  return [
    ...(src.web && fb ? [t('Browser', 'Open a web page', 'New page', { do: 'web', botId: fb.id })] : []),
    t('File', 'From your Library', 'Pick file', { do: 'library' }),
    ...(fb ? [t('Canvas', 'A live board with a Bot', 'Pick canvas', { do: 'canvases' })] : []),
    t('Preview', 'A local app, shown live', 'Pick app', { do: 'previewField' }),
    ...(src.debate && fb ? [t('Debate', 'Two Bots argue, you judge', 'Start debate', { do: 'debate', botId: fb.id })] : []),
  ]
}

const hot = (t: { id: string; lastActivityAt: number; hot?: boolean }) => (t.hot ? 1e15 : 0) + t.lastActivityAt

/** What the page shows for `query`, both columns. Typed text goes through the ⌘N matcher (buildRows) plus the open pages; empty text shows Continue (Running or Needs you threads first, then recent) and Start. */
export function newTabModel(query: string, src: NewTabSource, perSection = 3): Model {
  const live = src.threads.filter((t) => !t.archived)
  const archived = src.threads.filter((t) => t.archived)
  let ranked: Choice[]
  const q = query.trim()
  if (q) {
    const rows = buildRows(query, src).flatMap((r) => fromRow(r, src) ?? [])
    const auto = parseQuery(query).mode === 'auto'
    const scored = auto ? src.pages.map((p) => ({ p, s: Math.max(textScore(q, p.title), textScore(q, p.host), textScore(urlKey(q), urlKey(p.url))) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s) : []
    const strong = scored.filter((x) => x.s >= 80).map((x) => pageChoice(x.p, src)), weak = scored.filter((x) => x.s < 80).map((x) => pageChoice(x.p, src))
    const tile = auto ? tiles(src).filter((c) => textScore(q, c.label) >= 80) : []
    const bot = src.focusBot?.id ?? src.bots[0]?.id
    // Plain words (not a Bot, thread or address) can also be searched for in the Browser tab: last, so Enter still opens what was typed for.
    const search: Choice[] = src.web && bot && auto && !classifyUrl(q) ? [{ column: 'start', group: GROUP.make, kind: 'link', label: `Search the web for \u201c${q}\u201d`, botId: bot, verb: 'Search', act: { do: 'web', botId: bot, url: webTarget(q, src.searchEngine)!.url } }] : []
    ranked = [...strong, ...rows, ...weak, ...tile, ...search]
  } else if (src.archivedOnly) {
    ranked = [...archived].sort((a, b) => b.lastActivityAt - a.lastActivityAt).slice(0, 12).flatMap((t) => fromRow({ k: 'thread', t }, src) ?? [])
  } else {
    const recent = (kind: 'file' | 'canvas') => src.items.filter((i) => i.kind === kind)
    const things = [...recent('file'), ...recent('canvas')].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, perSection)
    ranked = [
      ...live.filter((t) => t.title && t.title !== 'New thread').sort((a, b) => hot(b) - hot(a)).slice(0, perSection + 2).flatMap((t) => fromRow({ k: 'thread', t }, src) ?? []),
      ...things.flatMap((i) => fromRow({ k: 'item', i }, src) ?? []),
      ...src.pages.map((p) => pageChoice(p, src)),
      ...src.bots.flatMap((b) => fromRow({ k: 'bot', bot: b, message: '' }, src) ?? []),
      ...tiles(src),
    ]
  }
  const cont = ranked.filter((c) => c.column === 'continue'), start = ranked.filter((c) => c.column === 'start')
  const all = [...cont, ...start]
  const fb = src.focusBot?.id
  const best = q ? (ranked[0] ? all.indexOf(ranked[0]) : -1) : src.archivedOnly ? (all.length ? 0 : -1) : Math.max(0, all.findIndex((c) => c.kind === 'bot' && c.botId === fb))
  return { cont, start, all, best, archived: archived.length }
}
