// Reads the owner's Chrome profile (cookies, Login Data, Bookmarks, History) for the owner's own Browser tab. Electron-free; the sqlite runner and the
// Keychain are injectable so tests use fixture files and a fake key. Same technique as the daemon's Bot import (daemon/src/chrome.ts), same shared decryptor.
import { execFile } from 'node:child_process'
import { deriveKey, PROFILE_RE } from '@boathouse/protocol/chromecrypto'
import type { ChromeCookie, OwnerProfile, OwnerSite } from '@boathouse/protocol'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { bookmarksOf, cookiesFromRows, historyOf, iconsOf, loginsFromRows, profilesOf, HISTORY_DAYS, type HistoryRow, type OwnerLogin } from './chromeOwnerLogic'

type Row = Record<string, unknown>
export interface ReadOpts {
  root?: string
  /** The "Chrome Safe Storage" password. Asking for it is what makes macOS show its Keychain prompt. */
  keychain?: () => Promise<string>
  sqlite?: (db: string, sql: string) => Promise<Row[]>
  tmp?: string
  now?: () => number
}
export interface Want { cookies: boolean; passwords: boolean; bookmarks: boolean; history: boolean }
export interface Read { /** Parts whose database could not be read (corrupt, locked, unreadable): the rest of the import still stands. */ failed: (keyof Want)[]; cookies: ChromeCookie[]; skippedCookies: number; logins: OwnerLogin[]; bookmarks: OwnerSite[]; history: HistoryRow[]; /** Chrome's favicons for the bookmarked and recent sites (origin to data: URL). */ icons: Record<string, string> }
export const KEYCHAIN_DENIED = 'Keychain access was denied.'

export const chromeRoot = (): string => join(homedir(), 'Library', 'Application Support', 'Google', 'Chrome')
const run = (file: string, args: string[]): Promise<string> => new Promise((res, rej) => execFile(file, args, { maxBuffer: 256 * 1024 * 1024, timeout: 120_000 }, (e, out) => (e ? rej(e) : res(out))))
const defaultSqlite = async (db: string, sql: string): Promise<Row[]> => { const out = (await run('/usr/bin/sqlite3', ['-json', db, sql])).trim(); return out ? (JSON.parse(out) as Row[]) : [] }
const defaultKeychain = async (): Promise<string> => {
  try { return (await run('/usr/bin/security', ['find-generic-password', '-w', '-s', 'Chrome Safe Storage', '-a', 'Chrome'])).replace(/\n$/, '') } catch { throw new Error(KEYCHAIN_DENIED) }
}

/** BOATHOUSE_CHROME_ROOT names another Chrome folder. Under BOATHOUSE_E2E=1 the real one is never used: with no override the root is an empty temp path. undefined = the real default. */
export const resolveChromeRoot = (env: NodeJS.ProcessEnv = process.env): string | undefined =>
  env.BOATHOUSE_CHROME_ROOT || (env.BOATHOUSE_E2E === '1' ? join(tmpdir(), 'boathouse-e2e-no-chrome') : undefined)

export const readProfiles = (root = chromeRoot()): OwnerProfile[] => {
  try { return profilesOf(readFileSync(join(root, 'Local State'), 'utf8')) } catch { return profilesOf('') }
}

/** Copies a (locked) db and its `-wal` to a private temp dir, runs `fn` on the copy, always deletes it. */
async function withCopy<T>(srcs: string[], tmp: string, fn: (db: string) => Promise<T>): Promise<T | undefined> {
  const src = srcs.find((p) => existsSync(p))
  if (!src) return undefined
  const dir = mkdtempSync(join(tmp, 'boathouse-owner-chrome-'))
  try {
    chmodSync(dir, 0o700)
    const db = join(dir, 'db')
    copyFileSync(src, db)
    try { copyFileSync(`${src}-wal`, `${db}-wal`) } catch { /* only present while Chrome runs */ }
    return await fn(db)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

/** Reads what `want` names from one profile. The Keychain is asked once, and only for cookies or passwords. Plaintext lives in the returned value only. */
export async function readChrome(profile: string, want: Want, o: ReadOpts = {}, onStep: (s: keyof Want) => void = () => {}): Promise<Read> {
  if (!PROFILE_RE.test(profile)) throw new Error('That is not a Chrome profile folder.')
  const root = o.root ?? chromeRoot(), sqlite = o.sqlite ?? defaultSqlite, tmp = o.tmp ?? tmpdir(), nowMs = (o.now ?? Date.now)()
  const dir = join(root, profile)
  if (!existsSync(dir)) throw new Error('Chrome has no data for that profile.')
  const key = want.cookies || want.passwords ? deriveKey(await (o.keychain ?? defaultKeychain)()) : undefined
  const out: Read = { failed: [], cookies: [], skippedCookies: 0, logins: [], bookmarks: [], history: [], icons: {} }
  if (want.cookies && key) {
    onStep('cookies')
    const r = await withCopy([join(dir, 'Network', 'Cookies'), join(dir, 'Cookies')], tmp, async (db) => ({
      rows: await sqlite(db, 'SELECT host_key, name, value, hex(encrypted_value) AS enc, path, expires_utc, is_secure, is_httponly, samesite FROM cookies'),
      version: Number((await sqlite(db, "SELECT value FROM meta WHERE key = 'version'").catch(() => []))[0]?.value) || 0,
    })).catch(() => { out.failed.push('cookies'); return undefined })
    if (r) { const c = cookiesFromRows(r.rows, key, r.version, nowMs / 1000); out.cookies = c.cookies; out.skippedCookies = c.skipped }
  }
  if (want.passwords && key) {
    onStep('passwords')
    const rows = await withCopy([join(dir, 'Login Data')], tmp, (db) => sqlite(db, 'SELECT origin_url, username_value, hex(password_value) AS enc, blacklisted_by_user FROM logins')).catch(() => { out.failed.push('passwords'); return undefined })
    if (rows) out.logins = loginsFromRows(rows, key)
  }
  if (want.bookmarks) {
    onStep('bookmarks')
    try { out.bookmarks = bookmarksOf(readFileSync(join(dir, 'Bookmarks'), 'utf8')) } catch { /* none */ }
  }
  if (want.history) {
    onStep('history')
    const since = Math.round((nowMs / 1000 - HISTORY_DAYS * 86_400 + 11_644_473_600) * 1_000_000) // WebKit microseconds
    const rows = await withCopy([join(dir, 'History')], tmp, (db) => sqlite(db, `SELECT url, title, visit_count, last_visit_time FROM urls WHERE last_visit_time > ${since} ORDER BY last_visit_time DESC LIMIT 20000`)).catch(() => { out.failed.push('history'); return undefined })
    if (rows) out.history = historyOf(rows, nowMs)
  }
  if (want.bookmarks || want.history) { // Chrome's own icons for those sites, so a favorite shows its icon without a fetch; a profile without the file just has none
    const origins = new Set<string>()
    for (const s of [...out.bookmarks, ...out.history]) { try { origins.add(new URL(s.url).origin) } catch { /* skip */ } }
    const rows = await withCopy([join(dir, 'Favicons')], tmp, (db) => sqlite(db, 'SELECT m.page_url AS page_url, b.width AS width, hex(b.image_data) AS img FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id = m.icon_id')).catch(() => undefined)
    if (rows) out.icons = iconsOf(rows, origins)
  }
  return out
}
