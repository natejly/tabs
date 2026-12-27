// The owner's own Chrome import, pure half (Electron-free: tests load it directly). Everything here runs in the desktop main process only.
// A saved password exists as plaintext in main's memory for one fill and nowhere else: never in a return value that crosses IPC, never in a log.
import { isPublicSuffix, registrableDomain, SEARCH_ENGINES, type SearchEngineId, type ChromeCookie, type OwnerLoginInfo, type OwnerProfile, type OwnerSite, type OwnerSuggest } from '@boathouse/protocol'
import { PROFILE_RE, WIN_EPOCH_S, decryptValue, type CookieKey } from '@boathouse/protocol/chromecrypto'
import { randomUUID } from 'node:crypto'
import { isWebUrl } from '../shared/webUrl'
import { favoriteTitle, looksLikeUrl } from '../shared/siteName'
import { jarDetails } from './webGuard'

export interface OwnerLogin { id: string; origin: string; username: string; password: string }
/** What main keeps, sealed with Electron safeStorage in one file. `cookies` are names and addresses only (no values), kept so "Remove imported Chrome data" can take them back out. */
/** A visited page: `imported` rows came from Chrome (removed with the import); the rest were recorded from the owner's own Browser-tab visits. */
/** `botIds`: the Bots whose Browser tabs recorded the visit (the per-project history); imported rows have none. */
export type HistoryRow = OwnerSite & { visits: number; imported?: boolean; botIds?: string[] }
export interface OwnerStore { importedAt: number; cookies: { url: string; name: string }[]; logins: OwnerLogin[]; bookmarks: OwnerSite[]; history: HistoryRow[]; /** Chrome's own favicons for bookmarked and recent sites (origin to data: URL), read at import and sealed with the bookmarks. */ icons: Record<string, string>; /** Settings > Browser > Autofill passwords; unset means on. */ autofill?: boolean; /** The browser the stored cookies came from; a new import from the same one replaces them, from another adds. */ source?: string; /** The same for saved passwords. */ pwSource?: string }
export const emptyStore = (): OwnerStore => ({ importedAt: 0, cookies: [], logins: [], bookmarks: [], history: [], icons: {} })
/** The store read back from disk, forced to its shape: arrays that are arrays, rows that are objects with string titles and addresses. A hand-edited or half-written file costs its bad rows, never the New tab. */
export function cleanStore(raw: unknown): OwnerStore {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [])
  const site = (x: Record<string, unknown>): OwnerSite | null => (typeof x.url === 'string' && x.url ? { kind: x.kind === 'bookmark' ? 'bookmark' : 'visited', title: typeof x.title === 'string' ? x.title : String(x.url), url: x.url, at: Number(x.at) || 0, ...(x.bar ? { bar: true } : {}), ...(typeof x.path === 'string' ? { path: x.path.slice(0, 500) } : {}) } : null)
  const bookmarks = rows(r.bookmarks).flatMap((x) => { const s = site(x); return s ? [s] : [] })
  const history = rows(r.history).flatMap((x): HistoryRow[] => { const s = site(x); return s ? [{ ...s, visits: Math.max(1, Number(x.visits) || 1), ...(x.imported ? { imported: true } : {}), ...(Array.isArray(x.botIds) ? { botIds: x.botIds.filter((b): b is string => typeof b === 'string').slice(0, 20) } : {}) }] : [] })
  const logins = rows(r.logins).filter((x): x is Record<string, unknown> & OwnerLogin => ['id', 'origin', 'username', 'password'].every((k) => typeof x[k] === 'string'))
  const cookies = rows(r.cookies).filter((x): x is Record<string, unknown> & { url: string; name: string } => typeof x.url === 'string' && typeof x.name === 'string')
  const icons = r.icons && typeof r.icons === 'object' && !Array.isArray(r.icons) ? Object.fromEntries(Object.entries(r.icons).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {}
  return { importedAt: Number(r.importedAt) || 0, cookies, logins, bookmarks, history, icons, ...(r.autofill === false ? { autofill: false } : {}), ...(typeof r.source === 'string' ? { source: r.source.slice(0, 20) } : {}), ...(typeof r.pwSource === 'string' ? { pwSource: r.pwSource.slice(0, 20) } : {}) }
}
export const HISTORY_DAYS = 90
export const CAPS = { cookies: 50_000, logins: 5_000, bookmarks: 5_000, history: 5_000, recorded: 20_000 }

type Row = Record<string, unknown>
const num = (v: unknown): number => Number(v) || 0
const str = (v: unknown, max = 500): string => String(v ?? '').slice(0, max)

/** Chrome's profiles from Local State: folder, display name, and the signed-in email when it has one. Falls back to Default. */
export function profilesOf(localState: string): OwnerProfile[] {
  try {
    const cache = (JSON.parse(localState) as { profile?: { info_cache?: Record<string, { name?: string; user_name?: string }> } }).profile?.info_cache ?? {}
    const list = Object.entries(cache).filter(([dir]) => PROFILE_RE.test(dir)).map(([dir, v]): OwnerProfile => ({ dir, name: str(v?.name || dir, 80), ...(v?.user_name ? { email: str(v.user_name, 120) } : {}) }))
    if (list.length) return list.sort((a, b) => (a.dir === 'Default' ? -1 : b.dir === 'Default' ? 1 : a.dir.localeCompare(b.dir, 'en', { numeric: true })))
  } catch { /* no Local State: Default only */ }
  return [{ dir: 'Default', name: 'Default' }]
}

type Details = NonNullable<ReturnType<typeof jarDetails>>
/** Electron `cookies.set` details for one Chrome cookie, or null (expired, or not a cookie the jar can hold). The owner's import sets a cookie for its own site only. */
export function cookieToDetails(c: ChromeCookie, nowS: number): Details | null {
  if (c.expires !== undefined && c.expires <= nowS) return null
  const host = c.host.replace(/^\./, '').toLowerCase()
  if (!host || !/^[a-z0-9.-]+$/.test(host) && !/^\[[0-9a-f:]+\]$/.test(host)) return null
  if (isPublicSuffix(host)) return null // a cookie on github.io itself belongs to no one site
  const d = jarDetails(c, registrableDomain(host))
  if (!d) return null
  if (d.sameSite === 'no_restriction' && !d.secure) d.sameSite = 'unspecified' // SameSite=None needs Secure, or the jar refuses it
  return d
}

/** Cookie rows (decrypted by the caller) to the owner's import. `skipped` counts what could not be read (a v11 value, a changed key). */
export function cookiesFromRows(rows: Row[], key: CookieKey, dbVersion: number, nowS: number): { cookies: ChromeCookie[]; skipped: number; unsupported: number } {
  const cookies: ChromeCookie[] = []
  let skipped = 0, unsupported = 0
  for (const r of rows) {
    const host = str(r.host_key, 253)
    const exp = num(r.expires_utc)
    const expires = exp ? Math.floor(exp / 1e6 - WIN_EPOCH_S) : undefined
    if (expires !== undefined && expires <= nowS) continue
    const enc = Buffer.from(str(r.enc, 1 << 20), 'hex')
    const plain = enc.length ? decryptValue(key, enc, host, dbVersion) : str(r.value, 1 << 16)
    if (plain === undefined || plain === '') { skipped++; if (enc.length && !/^v1[01]/.test(enc.toString('latin1', 0, 3))) unsupported++; continue }
    cookies.push({ host, name: str(r.name), value: plain, path: str(r.path || '/'), secure: !!num(r.is_secure), httpOnly: !!num(r.is_httponly), sameSite: ({ 0: 'None', 1: 'Lax', 2: 'Strict' } as const)[num(r.samesite) as 0 | 1 | 2] ?? 'unspecified', ...(expires !== undefined ? { expires } : {}) })
    if (cookies.length >= CAPS.cookies) break
  }
  return { cookies, skipped, unsupported }
}

/** Saved logins from `Login Data` rows. Never-save entries, blank passwords, non-web origins and ones that cannot be decrypted are dropped; one account per origin and username. */
export function loginsFromRows(rows: Row[], key: CookieKey): OwnerLogin[] {
  const out = new Map<string, OwnerLogin>()
  for (const r of rows) {
    const origin = str(r.origin_url, 2000)
    if (!isWebUrl(origin) || num(r.blacklisted_by_user)) continue
    const enc = Buffer.from(str(r.enc, 1 << 16), 'hex')
    const password = enc.length ? decryptValue(key, enc, '', 0) : undefined
    if (!password) continue
    const username = str(r.username_value, 300)
    out.set(`${new URL(origin).origin}\n${username}`, { id: randomUUID(), origin: new URL(origin).origin, username, password })
    if (out.size >= CAPS.logins) break
  }
  return [...out.values()]
}

/** The engine a Chromium profile searches with, when Tabs has the same one (`Preferences`). */
export function searchEngineOf(preferences: string): SearchEngineId | undefined {
  try {
    const d = (JSON.parse(preferences) as { default_search_provider_data?: { template_url_data?: { url?: unknown } } }).default_search_provider_data?.template_url_data
    const url = str(d?.url, 500)
    if (url.startsWith('{google:')) return 'google'
    const host = new URL(url).hostname.replace(/^www\./, '')
    return SEARCH_ENGINES.find((e) => e.host && e.host.replace(/^www\./, '') === host)?.id
  } catch { return undefined }
}

/** Chrome's Bookmarks file (bar, other, mobile) flattened to rows, folders skipped, web addresses only. A direct child of the bookmarks bar is flagged `bar` (Chrome's favorites). Throws on a damaged file. */
export function bookmarksOf(json: string): OwnerSite[] {
  const out: OwnerSite[] = []
  const walk = (n: any, bar: boolean, path: string[]): void => {
    if (!n || out.length >= CAPS.bookmarks) return
    if (n.type === 'url' && isWebUrl(String(n.url ?? ''))) out.push({ kind: 'bookmark', title: str(n.name || n.url, 200), url: str(n.url, 2000), at: Math.max(0, Math.round(num(n.date_added) / 1000 - WIN_EPOCH_S * 1000)), ...(bar ? { bar: true } : {}), path: path.join('/').slice(0, 500) })
    const into = n.type === 'folder' && n.name ? [...path, str(n.name, 80).replace(/\//g, '-')] : path
    for (const c of Array.isArray(n.children) ? n.children : []) walk(c, false, into)
  }
  const roots = (JSON.parse(json) as { roots?: Record<string, any> }).roots
  if (!roots || typeof roots !== 'object') throw new Error('Not a bookmarks file.')
  for (const [k, r] of Object.entries(roots)) for (const c of Array.isArray(r?.children) ? r.children : []) walk(c, k === 'bookmark_bar', [k === 'bookmark_bar' ? 'bar' : 'other']) // a root's own name ("Other bookmarks") is not a folder of ours
  return out
}

/** The favorites: the bookmarks-bar items only, in Chrome's order (what the Open box lists). */
export const favoritesOf = (store: Pick<OwnerStore, 'bookmarks'>, limit = 12): OwnerSite[] => store.bookmarks.filter((b) => b.bar).slice(0, limit).map((b) => ({ kind: b.kind, title: favoriteTitle(b.title, b.url), url: b.url, at: b.at, bar: true }))

/** `urls` rows (newest first) to history rows: the last 90 days, web addresses only. */
export function historyOf(rows: Row[], nowMs: number): HistoryRow[] {
  const out: HistoryRow[] = []
  for (const r of rows) {
    const url = str(r.url, 2000)
    const at = Math.round(num(r.last_visit_time) / 1000 - WIN_EPOCH_S * 1000)
    if (!isWebUrl(url) || at < nowMs - HISTORY_DAYS * 86_400_000) continue
    out.push({ kind: 'visited', title: str(r.title || url, 200), url, at, visits: Math.max(1, num(r.visit_count)), imported: true })
    if (out.length >= CAPS.history) break
  }
  return out
}

const hostOf = (url: string): string => { try { return new URL(url).hostname.toLowerCase() } catch { return '' } }
const siteOf = (host: string): string => registrableDomain(host.replace(/^www\./, ''))

/** What the renderer is told about a saved login: where and which account. The password is not a field of this type. */
export const loginInfo = (l: OwnerLogin): OwnerLoginInfo => ({ id: l.id, site: siteOf(hostOf(l.origin)), host: hostOf(l.origin), username: l.username })

const LOOPBACK = /^(127\.0\.0\.1|([a-z0-9-]+\.)*localhost|\[::1\])$/ // *.localhost resolves to this Mac in Chromium too
/** A page's host when a login may be offered or filled there: https, or plain http on this Mac itself (a secure context, and nothing crosses a network). No address with a user or password in it. */
export function siteHost(pageUrl: string): string | null {
  let u: URL
  try { u = new URL(pageUrl) } catch { return null }
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.test(u.hostname)))) return null
  return u.hostname.toLowerCase()
}
/** The same host, or one registrable domain (never a substring: evil-example.com is not example.com). */
const hostsMatch = (a: string, b: string): boolean => !!b && (a === b || (registrableDomain(a) === registrableDomain(b) && /\./.test(registrableDomain(a))))

/** A login may be offered or filled on a page only when the page passes siteHost and shares the login's host or registrable domain. */
export function loginMatches(l: { origin: string }, pageUrl: string): boolean {
  const a = siteHost(pageUrl)
  return !!a && hostsMatch(a, hostOf(l.origin))
}

/** What "bring this site from Chrome" keeps of a read: the cookies and saved logins for the page's site, nothing else. */
export function forSite<L extends { origin: string }>(pageUrl: string, cookies: ChromeCookie[], logins: L[]): { cookies: ChromeCookie[]; logins: L[] } {
  const a = siteHost(pageUrl)
  if (!a) return { cookies: [], logins: [] }
  return { cookies: cookies.filter((c) => hostsMatch(a, c.host.replace(/^\./, '').toLowerCase())), logins: logins.filter((l) => loginMatches(l, pageUrl)) }
}

/** Page-script helper: a field the owner could see and type in. Zero-size, tiny, off-screen, transparent, hidden or disabled fields are skipped, so a phishing page's invisible honeypot never receives a password. */
const USABLE_JS = `const usable = (e) => {
    if (!e || !e.isConnected || e.disabled || e.readOnly) return false
    const r = e.getBoundingClientRect()
    if (!(r.width >= 8 && r.height >= 8)) return false
    if (r.right + (globalThis.scrollX || 0) <= 0 || r.bottom + (globalThis.scrollY || 0) <= 0) return false
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false }
    return true
  }
  const setValue = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })) }`

/** The page script that says whether a sign-in form (a visible password field) is showing. Runs in the isolated world and returns only true or false. ponytail: a username-only first step (no password field yet) is not detected. */
export const LOGIN_FORM_SCRIPT = `(() => { ${USABLE_JS}
  return [...document.querySelectorAll('input[type=password]')].some(usable) })()`

/**
 * The page script for one fill. Runs in an isolated world (its own copy of the DOM wrappers: the page's scripts cannot see its variables or patched setters). Returns only a status word.
 * `auto` (autofill on load, no click): needs a password field, never overwrites something already typed. Every field it fills is remembered in the isolated world so a hand-over can clear them.
 */
export function fillScript(username: string, password: string, auto = false): string {
  return `(() => {
  const U = ${JSON.stringify(username)}, P = ${JSON.stringify(password)}, AUTO = ${auto ? 'true' : 'false'}
  ${USABLE_JS}
  const mine = (globalThis.__tabsAfFilled ||= new Map())
  const set = (e, v) => { setValue(e, v); mine.set(e, v) }
  const pw = [...document.querySelectorAll('input[type=password]')].filter(usable)[0]
  if (AUTO && (!pw || pw.value)) return 'none'
  const users = [...(pw && pw.form ? pw.form : document).querySelectorAll('input:not([type]),input[type=text],input[type=email],input[type=tel]')].filter(usable)
  const user = pw ? users.filter((u) => u.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop() : users[0]
  const fillUser = user && U && !(AUTO && user.value)
  if (fillUser) set(user, U)
  if (pw) set(pw, P)
  return pw ? (fillUser ? 'both' : 'password') : fillUser ? 'username' : 'none'
})()`
}

/** Empties whatever fillScript put in the page (only values still equal to what was filled), so a page handed to a Bot carries no saved password. Returns the count. */
export const CLEAR_FILLED_SCRIPT = `(() => {
  const mine = globalThis.__tabsAfFilled
  if (!mine) return 0
  let n = 0
  for (const [e, v] of mine) { if (e.isConnected && e.value === v) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); n++ } }
  mine.clear()
  return n
})()`

/** The focused sign-in field, as numbers only: where it is (CSS px in the page) and whether it is the password box. Null when focus is elsewhere, in an iframe, or on a hidden field. */
export const FOCUS_PROBE_SCRIPT = `(() => { ${USABLE_JS}
  const e = document.activeElement
  if (!e || e.tagName !== 'INPUT') return null
  const t = (e.getAttribute('type') || 'text').toLowerCase()
  if (!['text', 'email', 'tel', 'password'].includes(t) || !usable(e)) return null
  if (t !== 'password' && ![...(e.form || document).querySelectorAll('input[type=password]')].some(usable)) return null
  const r = e.getBoundingClientRect()
  return { x: Math.round(r.left), y: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }
})()`

const urlKey = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase()

/** Records one visit of the owner's own Browser tab: web addresses only (no credentials, no other scheme), the fragment dropped, one row per address with a count. Returns false when nothing was recorded. */
export function recordVisit(history: HistoryRow[], url: string, title: string, nowMs: number, botId?: string): boolean {
  if (!isWebUrl(url)) return false
  const u = new URL(url)
  u.hash = ''
  const key = u.href
  const row = history.find((h) => h.url === key)
  if (row) { row.visits++; row.at = nowMs; if (title) row.title = str(title, 200); if (botId && !row.botIds?.includes(botId)) row.botIds = [...(row.botIds ?? []), botId].slice(-20) }
  else {
    history.push({ kind: 'visited', title: str(title || key, 200), url: key, at: nowMs, visits: 1, ...(botId ? { botIds: [botId] } : {}) })
    if (history.length > CAPS.recorded) { history.sort((a, b) => b.at - a.at); history.length = CAPS.recorded }
  }
  return true
}
/** The title of the page just visited (it arrives after the navigation). */
export function setVisitTitle(history: HistoryRow[], url: string, title: string, botId?: string): void {
  if (!title || !isWebUrl(url)) return
  const u = new URL(url); u.hash = ''
  const row = history.find((h) => h.url === u.href)
  if (row) { row.title = str(title, 200); if (botId && !row.botIds?.includes(botId)) row.botIds = [...(row.botIds ?? []), botId].slice(-20) } // the tab's Bot is known by now even if the first navigation beat it
}

/** How well `s` answers typed text `q`, 0 = not at all. Host-prefix matches lead, then word starts in the title, then substrings; visits (log) and recency (week half-life) order the rest; a bookmark gets a lift. */
export function siteScore(s: OwnerSite, q: string, nowMs: number): number {
  const key = urlKey(s.url), host = key.split(/[/?#]/)[0]!, title = s.title.toLowerCase()
  const t = urlKey(q)
  const match = host.startsWith(t) ? 100 : key.startsWith(t) ? 80 : host.includes(t) ? 40 : title.split(/\s+/).some((w) => w.startsWith(q.toLowerCase())) ? 30 : key.includes(t) ? 20 : title.includes(q.toLowerCase()) ? 10 : 0
  if (!match) return 0
  return match + Math.log2(1 + (s.visits ?? 1)) * 5 + (s.kind === 'bookmark' ? 15 : 0) + (s.at > 0 ? 10 * Math.pow(0.5, Math.max(0, nowMs - s.at) / (7 * 86_400_000)) : 0)
}

/** Bookmarks and visited pages for typed text, best first, one row per address (the bookmark wins a tie). */
export function rankSites(store: Pick<OwnerStore, 'bookmarks' | 'history'>, query: string, nowMs: number, limit = 5): OwnerSite[] {
  const q = query.trim()
  if (!q) return []
  const best = new Map<string, { s: OwnerSite; score: number }>()
  for (const s of [...store.bookmarks, ...store.history]) {
    const score = siteScore(s, q, nowMs)
    const k = urlKey(s.url), cur = best.get(k)
    if (score > 0 && (!cur || score > cur.score)) best.set(k, { s, score })
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((x) => ({ kind: x.s.kind, title: x.s.title, url: x.s.url, at: x.s.at, ...(x.s.visits ? { visits: x.s.visits } : {}) }))
}

/** Chrome's inline completion: the top row whose address (no scheme, no www) starts with what was typed completes it, the typed text kept as typed. Nothing when typing already is the whole address or an address has a space. */
export function inlineComplete(typed: string, rows: OwnerSite[]): string | undefined {
  const t = typed.replace(/^https?:\/\//i, '').replace(/^www\./i, '')
  if (!t || /\s/.test(typed)) return undefined
  const top = rows.map((r) => urlKey(r.url)).find((k) => k.startsWith(t.toLowerCase()))
  const rest = top && top.length > t.length ? top.slice(t.length) : ''
  return rest ? typed + rest : undefined
}

/** Address-bar suggestions: at most `limit` local rows and the inline completion of the best one. */
export function suggest(store: Pick<OwnerStore, 'bookmarks' | 'history'>, text: string, nowMs: number, limit = 6): OwnerSuggest {
  const rows = rankSites(store, text, nowMs, limit)
  const inline = inlineComplete(text, rows)
  return { rows, ...(inline ? { inline } : {}) }
}

/** Chrome's "most visited": the pages visited most (recency breaks ties), one per site, never sign-in or redirect pages or pages with no title. */
export function topSites(store: Pick<OwnerStore, 'history'>, limit = 6, botId?: string): OwnerSite[] {
  const sites = new Set<string>()
  return [...store.history].filter((s) => inScope(s, botId) && isWebUrl(s.url) && !isAuthPage(s.url) && !!s.title.trim() && !looksLikeUrl(s.title))
    .sort((a, b) => (b.visits ?? 1) - (a.visits ?? 1) || b.at - a.at)
    .filter((s) => { const k = siteOf(hostOf(s.url)); return !sites.has(k) && !!sites.add(k) })
    .slice(0, limit).map((s) => ({ kind: s.kind, title: s.title, url: s.url, at: s.at, ...(s.visits ? { visits: s.visits } : {}) }))
}

/** Per-project history: with a Bot id, only the pages that Bot's tabs visited; without, everything. */
const inScope = (s: HistoryRow, botId?: string): boolean => !botId || !!s.botIds?.includes(botId)

/** The History page: newest first, each row a visited page; a query narrows by title or address (every word must appear). */
export function historyList(store: Pick<OwnerStore, 'history'>, query: string, limit = 500, botId?: string): OwnerSite[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return [...store.history].filter((s) => inScope(s, botId) && isWebUrl(s.url) && words.every((w) => `${s.title} ${s.url}`.toLowerCase().includes(w)))
    .sort((a, b) => b.at - a.at).slice(0, limit).map((s) => ({ kind: s.kind, title: s.title, url: s.url, at: s.at, ...(s.visits ? { visits: s.visits } : {}) }))
}

/** Shift+Delete on a suggestion: the visited page goes from history (both a recorded and an imported row, any fragment). Bookmarks stay. True when a row was removed. */
export function forgetVisit(history: HistoryRow[], url: string): boolean {
  const key = urlKey(url)
  const keep = history.filter((h) => urlKey(h.url) !== key)
  const gone = keep.length !== history.length
  if (gone) history.splice(0, history.length, ...keep)
  return gone
}

const AUTH_HOST = /^(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com|appleid\.apple\.com|idmsa\.apple\.com|signin\.aws\.amazon\.com|id\.atlassian\.com|[^.]+\.okta(preview)?\.com|[^.]+\.auth0\.com|[^.]+\.onelogin\.com)$/i
const AUTH_PATH = /\/(signin|sign-in|sign_in|login|log-in|logout|logoff|signout|sign-out|oauth2?|sso|saml|callback|consent|authorize)(\/|$)|accountchooser/i
const AUTH_PARAM = /[?&](continue|redirect_uri|return_to|returnto|next|redirect_url)=/i
/** A sign-in or redirect step, not a page the owner wanted: known identity hosts, sign-in paths, and addresses carrying a redirect target. */
export function isAuthPage(url: string): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  return AUTH_HOST.test(u.hostname) || AUTH_PATH.test(u.pathname) || AUTH_PARAM.test(u.search)
}
/** A title with the noise that differs between two visits of the same page ("(3)", the account's email, separators) removed, for deduping. */
export const titleKey = (t: string): string => t.toLowerCase().replace(/\(\d+\)/g, ' ').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, ' ').replace(/[\s\-–—|·:]+/g, ' ').trim()

/** What the New tab shows before anything is typed: the first bookmarks as favorites (titles never an address), and the latest distinct visited pages (no sign-in or redirect pages, none without a title, one per site and title). Empty when nothing is imported. */
export function homeSites(store: Pick<OwnerStore, 'bookmarks' | 'history'>, favorites = 8, recent = 6): { favorites: OwnerSite[]; recent: OwnerSite[] } {
  const seen = new Set<string>()
  const pick = (s: OwnerSite): OwnerSite => ({ kind: s.kind, title: s.title, url: s.url, at: s.at })
  const fav = store.bookmarks.filter((s) => isWebUrl(s.url)).filter((s) => { const k = urlKey(s.url); return !seen.has(k) && !!seen.add(k) }).slice(0, favorites).map((s) => ({ ...pick(s), title: favoriteTitle(s.title, s.url) }))
  const sites = new Set<string>()
  const rec = [...store.history].filter((s) => isWebUrl(s.url) && !isAuthPage(s.url) && !!s.title.trim() && !looksLikeUrl(s.title)).sort((a, b) => b.at - a.at)
    .filter((s) => { const k = urlKey(s.url); return !seen.has(k) && !!seen.add(k) })
    .filter((s) => { const k = `${siteOf(hostOf(s.url))}|${titleKey(s.title)}`; return !sites.has(k) && !!sites.add(k) })
    .slice(0, recent).map(pick)
  return { favorites: fav, recent: rec }
}

/** Chrome's `Favicons` rows (page address, bitmap width, hex PNG) to one small icon per origin, for the origins asked for: the width nearest 32, PNGs only, 24 KB at most, 400 icons at most. */
export function iconsOf(rows: Row[], origins: ReadonlySet<string>): Record<string, string> {
  const best = new Map<string, { w: number; hex: string }>()
  for (const r of rows) {
    let o = ''
    try { o = new URL(str(r.page_url, 2000)).origin } catch { continue }
    const hex = str(r.img, 1 << 17).toLowerCase() // sqlite's hex() is upper case
    if (!origins.has(o) || !hex.startsWith('89504e47') || hex.length > 48_000) continue
    const w = num(r.width), cur = best.get(o)
    if (!cur || Math.abs(w - 32) < Math.abs(cur.w - 32)) best.set(o, { w, hex })
  }
  return Object.fromEntries([...best].slice(0, 400).map(([o, v]) => [o, `data:image/png;base64,${Buffer.from(v.hex, 'hex').toString('base64')}`]))
}

/** Bookmarks and visited pages for a typed query (the ⌘T / ⌘K rows). */
export const searchSites = (store: Pick<OwnerStore, 'bookmarks' | 'history'>, query: string, limit = 5, nowMs = Date.now()): OwnerSite[] => rankSites(store, query, nowMs, limit)

export const importSummary = (c: { cookies: number; sites: number; passwords: number; bookmarks: number; history: number }, want: { cookies: boolean; passwords: boolean; bookmarks: boolean; history: boolean }): string =>
  [want.cookies && `${c.cookies} cookies for ${c.sites} sites`, want.passwords && `${c.passwords} passwords`, want.bookmarks && `${c.bookmarks} bookmarks`, want.history && `${c.history} pages of history`].filter(Boolean).join(', ')
