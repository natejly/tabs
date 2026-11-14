// The owner's own Chrome import, pure half (Electron-free: tests load it directly). Everything here runs in the desktop main process only.
// A saved password exists as plaintext in main's memory for one fill and nowhere else: never in a return value that crosses IPC, never in a log.
import { registrableDomain, type ChromeCookie, type OwnerLoginInfo, type OwnerProfile, type OwnerSite } from '@boathouse/protocol'
import { PROFILE_RE, WIN_EPOCH_S, decryptValue } from '@boathouse/protocol/chromecrypto'
import { randomUUID } from 'node:crypto'
import { isWebUrl } from '../shared/webUrl'
import { jarDetails } from './webGuard'

export interface OwnerLogin { id: string; origin: string; username: string; password: string }
/** What main keeps, sealed with Electron safeStorage in one file. `cookies` are names and addresses only (no values), kept so "Remove imported Chrome data" can take them back out. */
export interface OwnerStore { importedAt: number; cookies: { url: string; name: string }[]; logins: OwnerLogin[]; bookmarks: OwnerSite[]; history: OwnerSite[] }
export const emptyStore = (): OwnerStore => ({ importedAt: 0, cookies: [], logins: [], bookmarks: [], history: [] })
export const HISTORY_DAYS = 90
export const CAPS = { cookies: 50_000, logins: 5_000, bookmarks: 5_000, history: 5_000 }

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
  const d = jarDetails(c, registrableDomain(host))
  if (!d) return null
  if (d.sameSite === 'no_restriction' && !d.secure) d.sameSite = 'unspecified' // SameSite=None needs Secure, or the jar refuses it
  return d
}

/** Cookie rows (decrypted by the caller) to the owner's import. `skipped` counts what could not be read (a v11 value, a changed key). */
export function cookiesFromRows(rows: Row[], key: Buffer, dbVersion: number, nowS: number): { cookies: ChromeCookie[]; skipped: number } {
  const cookies: ChromeCookie[] = []
  let skipped = 0
  for (const r of rows) {
    const host = str(r.host_key, 253)
    const exp = num(r.expires_utc)
    const expires = exp ? Math.floor(exp / 1e6 - WIN_EPOCH_S) : undefined
    if (expires !== undefined && expires <= nowS) continue
    const enc = Buffer.from(str(r.enc, 1 << 20), 'hex')
    const plain = enc.length ? decryptValue(key, enc, host, dbVersion) : str(r.value, 1 << 16)
    if (plain === undefined || plain === '') { skipped++; continue }
    cookies.push({ host, name: str(r.name), value: plain, path: str(r.path || '/'), secure: !!num(r.is_secure), httpOnly: !!num(r.is_httponly), sameSite: ({ 0: 'None', 1: 'Lax', 2: 'Strict' } as const)[num(r.samesite) as 0 | 1 | 2] ?? 'unspecified', ...(expires !== undefined ? { expires } : {}) })
    if (cookies.length >= CAPS.cookies) break
  }
  return { cookies, skipped }
}

/** Saved logins from `Login Data` rows. Never-save entries, blank passwords, non-web origins and ones that cannot be decrypted are dropped; one account per origin and username. */
export function loginsFromRows(rows: Row[], key: Buffer): OwnerLogin[] {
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

/** Chrome's Bookmarks file (bar, other, mobile) flattened to rows, folders skipped, web addresses only. */
export function bookmarksOf(json: string): OwnerSite[] {
  const out: OwnerSite[] = []
  const walk = (n: any): void => {
    if (!n || out.length >= CAPS.bookmarks) return
    if (n.type === 'url' && isWebUrl(String(n.url ?? ''))) out.push({ kind: 'bookmark', title: str(n.name || n.url, 200), url: str(n.url, 2000), at: Math.max(0, Math.round(num(n.date_added) / 1000 - WIN_EPOCH_S * 1000)) })
    for (const c of Array.isArray(n.children) ? n.children : []) walk(c)
  }
  try { for (const r of Object.values((JSON.parse(json) as { roots?: Record<string, unknown> }).roots ?? {})) walk(r) } catch { /* unreadable: none */ }
  return out
}

/** `urls` rows (newest first) to history rows: the last 90 days, web addresses only. */
export function historyOf(rows: Row[], nowMs: number): OwnerSite[] {
  const out: OwnerSite[] = []
  for (const r of rows) {
    const url = str(r.url, 2000)
    const at = Math.round(num(r.last_visit_time) / 1000 - WIN_EPOCH_S * 1000)
    if (!isWebUrl(url) || at < nowMs - HISTORY_DAYS * 86_400_000) continue
    out.push({ kind: 'visited', title: str(r.title || url, 200), url, at })
    if (out.length >= CAPS.history) break
  }
  return out
}

const hostOf = (url: string): string => { try { return new URL(url).hostname.toLowerCase() } catch { return '' } }
const siteOf = (host: string): string => registrableDomain(host.replace(/^www\./, ''))

/** What the renderer is told about a saved login: where and which account. The password is not a field of this type. */
export const loginInfo = (l: OwnerLogin): OwnerLoginInfo => ({ id: l.id, site: siteOf(hostOf(l.origin)), host: hostOf(l.origin), username: l.username })

/** A login may be offered or filled on a page only when the page is https and its host is the login's host or shares its registrable domain (never a substring: evil-example.com is not example.com). */
export function loginMatches(l: { origin: string }, pageUrl: string): boolean {
  let u: URL
  try { u = new URL(pageUrl) } catch { return false }
  if (u.protocol !== 'https:' || u.username || u.password) return false
  const a = u.hostname.toLowerCase(), b = hostOf(l.origin)
  return !!b && (a === b || (registrableDomain(a) === registrableDomain(b) && /\./.test(registrableDomain(a))))
}

/** The page script for one fill. Runs in an isolated world (its own copy of the DOM wrappers: the page's scripts cannot see its variables or patched setters). Returns only a status word. */
export function fillScript(username: string, password: string): string {
  return `(() => {
  const U = ${JSON.stringify(username)}, P = ${JSON.stringify(password)}
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
  const set = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })) }
  const pw = [...document.querySelectorAll('input[type=password]')].filter(vis)[0]
  const users = [...(pw && pw.form ? pw.form : document).querySelectorAll('input:not([type]),input[type=text],input[type=email],input[type=tel]')].filter(vis)
  const user = pw ? users.filter((u) => u.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop() : users[0]
  if (user && U) set(user, U)
  if (pw) set(pw, P)
  return pw ? (user ? 'both' : 'password') : user ? 'username' : 'none'
})()`
}

/** Bookmarks and visited pages for a typed query, bookmarks first, then newest. Substring on title and address, one row per address. */
export function searchSites(store: Pick<OwnerStore, 'bookmarks' | 'history'>, query: string, limit = 5): OwnerSite[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hit = (s: OwnerSite) => `${s.title}\n${s.url}`.toLowerCase().includes(q)
  const seen = new Set<string>()
  return [...store.bookmarks.filter(hit).sort((a, b) => b.at - a.at), ...store.history.filter(hit).sort((a, b) => b.at - a.at)].filter((s) => !seen.has(s.url) && !!seen.add(s.url)).slice(0, limit)
}

export const importSummary = (c: { cookies: number; sites: number; passwords: number; bookmarks: number; history: number }, want: { cookies: boolean; passwords: boolean; bookmarks: boolean; history: boolean }): string =>
  [want.cookies && `${c.cookies} cookies for ${c.sites} sites`, want.passwords && `${c.passwords} passwords`, want.bookmarks && `${c.bookmarks} bookmarks`, want.history && `${c.history} pages of history`].filter(Boolean).join(', ')
