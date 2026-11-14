import { previewLabel } from '../../../shared/previewUrl'
import { buildRows, classifyUrl, parseQuery, type Row, type Source } from './omnibox'
import { webTarget } from '../../../shared/webUrl'
import { itemTab, openTab, type OpenTab } from './workbench'

/**
 * The blank "New tab" page: what it offers and what each choice does. Pure (the UI is components/NewTab.tsx).
 * Typed text goes through the ⌘N matcher (lib/omnibox.ts buildRows); empty text shows the fixed sections.
 * A pick replaces the blank tab in place (replaceTab), except a new thread, which is made first (WorkTabs.newThread).
 */
export type Act =
  | { do: 'thread'; botId: string; message?: string }
  | { do: 'open'; tab: OpenTab }
  /** A Browser tab: made when picked (it needs its own id), blank when `url` is absent. */
  | { do: 'web'; botId: string; url?: string }
  | { do: 'external'; url: string }
  | { do: 'library' }
export type Section = 'bot' | 'browser' | 'file' | 'canvas' | 'thread' | 'link' | 'library'
export interface Choice { section: Section; label: string; sub?: string; botId?: string; act: Act }
export const SECTION_TITLE: Record<Section, string> = { bot: 'Chat with a Bot', browser: 'Browser', file: 'Files', canvas: 'Canvases', thread: 'Recent threads', link: 'Open', library: 'Library' }

let n = 0
/** A blank tab for `botId`, focused. Each one is its own tab (unique ref). */
export const openNewTab = (botId: string): void => openTab({ kind: 'new', ref: `${Date.now().toString(36)}${n++}`, botId, title: 'New tab' })

const botName = (src: Source, id: string) => src.bots.find((b) => b.id === id)?.name ?? ''

function fromRow(r: Row, src: Source): Choice | null {
  switch (r.k) {
    case 'bot': return { section: 'bot', label: r.bot.name, botId: r.bot.id, act: { do: 'thread', botId: r.bot.id, message: r.message || undefined } }
    case 'thread': return { section: 'thread', label: r.t.title || 'New thread', sub: botName(src, r.t.botId), botId: r.t.botId, act: { do: 'open', tab: { kind: 'thread', ref: r.t.id, botId: r.t.botId, title: r.t.title } } }
    case 'item': { const tab = itemTab(r.i.item, r.i.botId); return tab ? { section: r.i.kind, label: r.i.item.title, sub: botName(src, r.i.botId), botId: r.i.botId, act: { do: 'open', tab } } : null }
    case 'preview': return r.botId ? { section: 'link', label: `Open preview: ${previewLabel(r.url)}`, botId: r.botId, act: { do: 'open', tab: { kind: 'preview', ref: r.url, botId: r.botId, title: previewLabel(r.url) } } } : null
    case 'web': return { section: 'link', label: 'Open in Browser', sub: r.url, botId: r.botId, act: { do: 'web', botId: r.botId, url: r.url } }
    case 'browser': return { section: 'link', label: `Open in ${botName(src, r.botId)}'s browser`, sub: r.url, botId: r.botId, act: { do: 'open', tab: { kind: 'browser', ref: r.url, botId: r.botId, title: previewLabel(r.url) } } }
    case 'external': return { section: 'link', label: 'Open in your browser', sub: r.url, act: { do: 'external', url: r.url } }
    default: return null // 'new' and 'ask' belong to the ⌘N box
  }
}

/** The choices for `query`, in display order (the arrow keys walk this list). */
export function newTabChoices(query: string, src: Source, perSection = 4): Choice[] {
  if (query.trim()) {
    const rows = buildRows(query, src).flatMap((r) => fromRow(r, src) ?? [])
    // Plain words (not a Bot, thread or address) can also be searched for in the Browser tab: last, so Enter still opens what was typed for.
    const bot = src.focusBot?.id ?? src.bots[0]?.id
    const q = query.trim()
    if (src.web && bot && parseQuery(query).mode === 'auto' && !classifyUrl(q)) rows.push({ section: 'link', label: `Search the web for \u201c${q}\u201d`, botId: bot, act: { do: 'web', botId: bot, url: webTarget(q)!.url } })
    return rows
  }
  const fb = src.focusBot
  const recent = (kind: 'file' | 'canvas') => src.items.filter((i) => i.kind === kind).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, perSection).flatMap((i) => fromRow({ k: 'item', i }, src) ?? [])
  const threads = src.threads.filter((t) => t.title && t.title !== 'New thread').sort((a, b) => b.lastActivityAt - a.lastActivityAt).slice(0, 3).flatMap((t) => fromRow({ k: 'thread', t }, src) ?? [])
  return [
    ...src.bots.flatMap((b) => fromRow({ k: 'bot', bot: b, message: '' }, src) ?? []),
    ...(src.web && fb ? [{ section: 'browser', label: 'Browser', sub: 'Browse the web in a tab', botId: fb.id, act: { do: 'web', botId: fb.id } } as Choice] : []),
    ...(src.browser && fb ? [{ section: 'browser', label: `${fb.name}'s browser`, botId: fb.id, act: { do: 'open', tab: { kind: 'browser', ref: fb.id, botId: fb.id, title: 'Browser' } } } as Choice] : []),
    ...recent('file'), ...recent('canvas'), ...threads,
    { section: 'library', label: 'Open from Library', act: { do: 'library' } },
  ]
}
