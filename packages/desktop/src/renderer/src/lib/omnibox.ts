import type { AgentStatus, OwnerSite, SearchHit } from '@boathouse/protocol'
import { fuzzyMatch } from './groupEntries'
import { CALLS } from './bean'
import { parsePreviewUrl, previewLabel } from '../../../shared/previewUrl'
import type { PanelItem } from './panel'

/**
 * The ⌘K box: what typed text means and how candidates rank. Pure (the UI is components/Omnibox.tsx).
 * Prefixes force a meaning: `@name` Bot, `?` ask, `/` or `~` file path, `#` thread, `>` commands (the old ⌘K palette). Otherwise the first match wins: a URL, then a Bot name, then fuzzy text.
 */
export type Filter = 'all' | 'session' | 'thread' | 'file' | 'canvas' | 'bot' | 'command' | 'search'
export const FILTERS: { id: Filter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'session', label: 'Sessions' }, { id: 'thread', label: 'Old threads' }, { id: 'file', label: 'Files' }, { id: 'canvas', label: 'Canvases' }, { id: 'bot', label: 'Bots' }, { id: 'command', label: 'Commands' }, { id: 'search', label: 'Search' }]

export interface OBot { id: string; name: string; status: AgentStatus; role?: string; currentSessionId?: string }
export interface OThread { id: string; botId: string; title: string; lastActivityAt: number; lastMessage?: string; /** Running or waiting on the owner: ranks first. */ hot?: boolean }
/** A command (⌘K's old Actions, Apps, Settings jumps, Crews, plugin actions, creating things). `run` is what the box does; `create` ones rank high on "new". */
export interface OCommand { id: string; label: string; run: string; /** A submenu: choosing it refills the box with `> <drill>` instead of running. */ drill?: string; detail?: string; shortcut?: string; keywords?: string; create?: boolean; strict?: boolean; always?: boolean }
/** A coding session (any project) the box opens as a tab. `snippet` is the full-text match, with the server's \u0001 \u0002 marks. */
export interface OSession { id: string; botId: string; title: string; repo: string; state: string; at: number; pinned?: boolean; snippet?: string }
export interface OItem { kind: 'file' | 'canvas'; item: PanelItem; botId: string; updatedAt: number }

export type Row =
  | { k: 'bot'; bot: OBot; message: string }
  | { k: 'thread'; t: OThread }
  | { k: 'session'; s: OSession }
  | { k: 'item'; i: OItem }
  | { k: 'preview'; url: string; botId: string }
  | { k: 'web'; url: string; botId: string }
  /** The owner's imported Chrome bookmark or visited page (desktop main matched it; owner-only, never shown to a Bot). */
  | { k: 'site'; s: OwnerSite; botId: string }
  | { k: 'browser'; url: string; botId: string }
  | { k: 'external'; url: string }
  | { k: 'ask'; botId: string; text: string }
  | { k: 'cmd'; c: OCommand }
  | { k: 'hit'; h: SearchHit }
export type Group = 'command' | 'bot' | 'session' | 'thread' | 'file' | 'canvas' | 'link' | 'ask' | 'search'
export const groupOf = (r: Row): Group => (r.k === 'item' ? r.i.kind : r.k === 'preview' || r.k === 'web' || r.k === 'site' || r.k === 'browser' || r.k === 'external' ? 'link' : r.k === 'cmd' ? 'command' : r.k === 'hit' ? 'search' : r.k)

export type Parsed =
  | { mode: 'empty' }
  | { mode: 'ask'; text: string }
  | { mode: 'bot'; name: string; message: string }
  | { mode: 'path'; text: string }
  | { mode: 'thread'; text: string }
  | { mode: 'cmd'; text: string }
  | { mode: 'auto'; text: string }

export function parseQuery(raw: string): Parsed {
  const s = raw.trim()
  if (!s) return { mode: 'empty' }
  if (s[0] === '?') return { mode: 'ask', text: s.slice(1).trim() }
  if (s[0] === '@') { const m = /^@(\S*)\s*([\s\S]*)$/.exec(s)!; return { mode: 'bot', name: m[1]!, message: m[2]!.trim() } }
  if (s[0] === '/' || s[0] === '~') return { mode: 'path', text: s.replace(/^~?\/?/, '') }
  if (s[0] === '>') return { mode: 'cmd', text: s.slice(1).trim() }
  if (s[0] === '#') return { mode: 'thread', text: s.slice(1).trim() }
  return { mode: 'auto', text: s }
}

const TLDS = 'com|org|net|io|dev|app|ai|co|me|xyz'
const URLISH = new RegExp(`^(https?://\\S+|(localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1\\]|\\d{1,3}(\\.\\d{1,3}){3}):\\d{1,5}(/\\S*)?|:\\d{2,5}|([a-z0-9-]+\\.)+(${TLDS})(:\\d{1,5})?(/\\S*)?)$`, 'i')

export type Link = { kind: 'local'; url: string } | { kind: 'external'; url: string }
/** URL-ish text: a loopback address is a Preview; any other site is only ever opened in the owner's browser. Multi-line or spaced text is never a URL. */
export function classifyUrl(text: string): Link | null {
  const s = text.trim()
  if (!s || /\s/.test(s) || !URLISH.test(s)) return null
  const p = parsePreviewUrl(s)
  if (p.ok) return { kind: 'local', url: p.url }
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(s)) return null
  try { const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); return u.protocol === 'https:' || u.protocol === 'http:' ? { kind: 'external', url: u.href } : null } catch { return null }
}

/** Exact 100, prefix 80, substring 40, else 0. */
export function textScore(q: string, text: string): number {
  const a = q.trim().toLowerCase(), t = text.toLowerCase()
  if (!a || !t) return 0
  return t === a ? 100 : t.startsWith(a) ? 80 : t.includes(a) ? 40 : 0
}
/** Up to 10, halving every day. */
export const recency = (at: number, now: number): number => (at > 0 ? 10 * Math.pow(0.5, Math.max(0, now - at) / 86_400_000) : 0)

export interface Source { /** Coding sessions, newest first (settled ones last): the empty box lists 12, typing matches them by title and project. */ sessions?: OSession[]; /** Full-text matches over what sessions said (the server's search). */ sessionHits?: OSession[]; bots: OBot[]; threads: OThread[]; items: OItem[]; focusBot?: OBot; now: number; localOk?: boolean; /** The in-app Browser tab kind exists. */ web?: boolean; browser?: boolean; commands?: OCommand[]; hits?: SearchHit[]; /** Empty box: the newest coding sessions, offered as recent things. */ recent?: SearchHit[]; /** Imported Chrome bookmarks and visited pages already matched to the typed text. */ sites?: OwnerSite[] }

const TIE: Group[] = ['session', 'thread', 'file', 'canvas', 'bot', 'command']
export const EMPTY_SESSIONS = 12
const PER_GROUP = 3, PER_FILTER = 8, PER_COMMANDS = 40, CREATE_BOOST = 25

/** Same matcher as the rest of the box (exact, prefix, substring), then fuzzy and keyword hits at a low score. Create commands get a boost so "new" lists them first. */
export function commandScore(q: string, c: OCommand): number {
  const t = q.trim()
  if (!t) return 1
  if (c.strict) return t.length >= 3 && c.label.toLowerCase().startsWith(t.toLowerCase()) ? 80 : 0 // Stop all: a deliberate prefix only
  const f = fuzzyMatch(t, c.label) // letters scattered across words ("dev" in "Hands-free voice") are not a match: they must sit together or start words
  const s = Math.max(textScore(t, c.label), f >= 0 && f >= 6 * (t.length - 1) ? 20 : 0, c.keywords?.includes(t.toLowerCase()) ? 30 : 0)
  return s ? s + (c.create ? CREATE_BOOST : 0) : c.always && /\s/.test(t) ? 1 : 0 // "Start a task" is always offered for a typed phrase
}

/** Bot name beats everything: exact name or a prefix of 2+ letters. */
const botRank = (q: string, name: string): number => { const s = textScore(q, name); return s === 100 ? 1000 : s === 80 && q.trim().length >= 2 ? 900 : s }

export function buildRows(raw: string, src: Source, filter: Filter = 'all'): Row[] {
  const p = parseQuery(raw), { focusBot: fb, now } = src
  const askText = p.mode === 'bot' ? p.message || raw.trim() : p.mode === 'empty' ? '' : p.mode === 'ask' || p.mode === 'auto' ? p.text : raw.trim()
  const ask: Row[] = fb && askText ? [{ k: 'ask', botId: fb.id, text: askText }] : []
  if (p.mode === 'empty') {
    // Recent real things across kinds. Old threads are history: found by typing, not offered here.
    const pool: { r: Row; at: number }[] = [
      ...src.items.map((i) => ({ r: { k: 'item', i } as Row, at: i.updatedAt })),
    ].filter((x) => filter === 'all' || filter === groupOf(x.r))
    const recent = pool.sort((a, b) => b.at - a.at).slice(0, src.sessions?.length ? 3 : 6).map((x) => x.r)
    const mine: Row[] = filter === 'all' || filter === 'session' ? (src.sessions ?? []).slice(0, EMPTY_SESSIONS).map((s) => ({ k: 'session', s })) : []
    const create = filter === 'all' || filter === 'command' ? (src.commands ?? []).filter((c) => c.create && !c.keywords?.includes('template')).slice(0, 3).map((c): Row => ({ k: 'cmd', c })) : []
    const sessions: Row[] = !mine.length && (filter === 'all' || filter === 'search') ? (src.recent ?? []).slice(0, 3).map((h) => ({ k: 'hit', h })) : []
    return filter === 'session' ? mine : [...mine, ...recent, ...sessions, ...create] // the 12 newest sessions first, so Enter goes back to the last one; the actions close the list
  }
  if (p.mode === 'ask') return p.text ? ask : []
  if (p.mode === 'cmd') {
    const hits = (src.commands ?? []).map((c) => ({ c, s: commandScore(p.text, c) })).filter((x) => x.s > 0)
    return [...(p.text ? hits.sort((a, b) => b.s - a.s) : hits).slice(0, PER_COMMANDS).map((x): Row => ({ k: 'cmd', c: x.c }))]
  }
  const text = p.mode === 'bot' ? p.name : p.text
  const scored: { r: Row; s: number; g: Group }[] = []
  const add = (r: Row, s: number) => { if (s > 0) scored.push({ r, s, g: groupOf(r) }) }
  const botName = (id: string) => src.bots.find((b) => b.id === id)?.name ?? ''
  const rows = (): Row[] => {
    const show = (g: Group) => filter === 'all' || filter === g
    const blank = !text.trim() // "#" or "/" alone: everything, newest first
    if (p.mode !== 'path' && p.mode !== 'thread' && show('bot')) for (const b of src.bots) add({ k: 'bot', bot: b, message: p.mode === 'bot' ? p.message : '' }, blank ? 1 : botRank(text, b.name))
    // A Bot's name also surfaces its threads and canvases, at 60%.
    const via = (id: string) => (p.mode === 'auto' ? textScore(text, botName(id)) * 0.6 : 0)
    if (p.mode !== 'path' && p.mode !== 'bot' && show('thread')) for (const t of src.threads) { const b = blank ? 1 : Math.max(textScore(text, t.title || 'Old thread'), via(t.botId)); add({ k: 'thread', t }, b ? b + recency(t.lastActivityAt, now) + (t.hot ? 15 : 0) : 0) }
    if (p.mode === 'auto' && show('session')) for (const s of src.sessions ?? []) { const b = Math.max(textScore(text, s.title), textScore(text, s.repo) * 0.6, via(s.botId)); add({ k: 'session', s }, b ? b + recency(s.at, now) + (s.pinned ? 5 : 0) : 0) }
    for (const i of src.items) {
      if (p.mode === 'thread' || p.mode === 'bot' || !show(i.kind)) continue
      const b = blank ? 1 : Math.max(textScore(text, i.item.title), via(i.botId))
      add({ k: 'item', i }, b ? b + recency(i.updatedAt, now) : 0)
    }
    if (p.mode === 'auto' && show('command')) {
      for (const c of src.commands ?? []) add({ k: 'cmd', c }, commandScore(text, c))
    }
    return scored.sort((a, b) => b.s - a.s || TIE.indexOf(a.g) - TIE.indexOf(b.g)).filter((x, _i, all) => filter !== 'all' || all.filter((y) => y.g === x.g && y.s > x.s).length < (x.g === 'command' ? PER_COMMANDS : PER_GROUP)).map((x) => x.r)
  }
  const found = rows().slice(0, filter === 'all' ? 12 : filter === 'command' ? PER_COMMANDS : PER_FILTER)
  const link = p.mode === 'auto' ? classifyUrl(text) : null
  const webBot = fb?.id ?? src.bots[0]?.id
  const linkRow: Row[] = !link ? [] : link.kind === 'local' ? [{ k: 'preview', url: link.url, botId: fb?.id ?? src.bots[0]?.id ?? '' }] : [...(src.web && webBot ? [{ k: 'web', botId: webBot, url: link.url } as Row] : []), ...(src.browser && fb ? [{ k: 'browser', botId: fb.id, url: link.url } as Row] : []), { k: 'external', url: link.url }]
  // Search hits (the old ⌘K typed search over chats, files, Library, memory, tasks, routines): after the ranked rows, before Ask.
  const known = new Set(found.flatMap((r) => (r.k === 'session' ? [r.s.id] : [])))
  const sessionRows: Row[] = p.mode === 'auto' && (filter === 'all' || filter === 'session') ? (src.sessionHits ?? []).filter((s) => !known.has(s.id)).slice(0, filter === 'all' ? PER_GROUP : 20).map((s) => ({ k: 'session', s })) : [] // what a session said, matched by the server
  const hitRows: Row[] = p.mode === 'auto' && (filter === 'all' || filter === 'search') ? (src.hits ?? []).slice(0, filter === 'all' ? PER_GROUP : 20).map((h) => ({ k: 'hit', h })) : []
  const siteRows: Row[] = p.mode === 'auto' && src.web && webBot && (filter === 'all' || filter === 'search') ? (src.sites ?? []).slice(0, 4).map((x) => ({ k: 'site', s: x, botId: webBot })) : []
  return [...linkRow, ...found, ...sessionRows, ...siteRows, ...hitRows, ...ask]
}

export const statusWord = (s: AgentStatus): string => CALLS[s] ?? CALLS.idle
export const rowLabel = (r: Row, bots: OBot[]): string => {
  const name = (id: string) => bots.find((b) => b.id === id)?.name ?? 'Bot'
  switch (r.k) {
    case 'bot': return r.bot.name
    case 'thread': return r.t.title || 'Old thread'
    case 'session': return r.s.title
    case 'item': return r.i.item.title
    case 'preview': return `Open preview: ${previewLabel(r.url)}`
    case 'web': return 'Open in Browser tab'
    case 'site': return r.s.title
    case 'browser': return `Open in ${name(r.botId)}'s browser`
    case 'external': return 'Open in your browser'
    case 'cmd': return r.c.label
    case 'hit': return r.h.title
    case 'ask': return `Ask ${name(r.botId)}: ${r.text}`
  }
}
