import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { browserSource, isPublicSuffix, registrableDomain, type ChromeCookie, type ChromeOrigin, type ChromeProfile } from '@boathouse/protocol'
import { decryptValue, deriveKey, PROFILE_RE, WIN_EPOCH_S } from '@boathouse/protocol/chromecrypto'

/**
 * The only code that touches Chrome's cookie database and the macOS Keychain. Nothing here is written anywhere: the key and every
 * plaintext value live in local variables for one request. Callers log counts and site names only.
 */
export const MAX_ORIGINS = 50
export const MAX_COOKIES = 5_000
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
export const KEYCHAIN_DENIED = 'Keychain access was denied.'
const TMP_PREFIX = 'boathouse-chrome-'

export class ChromeRefused extends Error {}

type Row = Record<string, unknown>
export interface ChromeOpts {
  /** `~/Library/Application Support/Google/Chrome`; injectable for tests. */
  root?: string
  /** Where another Chromium browser's profiles are; injectable for tests. */
  browserRoot?: (id: string) => string
  /** The "Chrome Safe Storage" password. Asking for it is what makes macOS show its prompt. Injectable. */
  keychain?: () => Promise<string>
  /** Where the per-request copy of the cookie database goes; injectable for tests. */
  tmp?: string
  /** Runs one fixed SELECT on a database file and returns its rows. Injectable. */
  sqlite?: (dbPath: string, sql: string) => Promise<Row[]>
  now?: () => number
}

export const chromeRoot = () => join(homedir(), 'Library', 'Application Support', 'Google', 'Chrome')

/** Removes copies a crashed or killed run left behind (they hold Chrome's encrypted cookies). Only our own prefix, only old ones. */
export async function sweepTemp(dir: string, olderThanMs: number, now = Date.now()): Promise<number> {
  let n = 0
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (!name.startsWith(TMP_PREFIX)) continue
    const p = join(dir, name)
    const st = await stat(p).catch(() => undefined)
    if (st?.isDirectory() && now - st.mtimeMs >= olderThanMs) { await rm(p, { recursive: true, force: true }).catch(() => {}); n++ }
  }
  return n
}

const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => execFile(file, args, { maxBuffer: 256 * 1024 * 1024, timeout: 120_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))))

const defaultSqlite = async (dbPath: string, sql: string): Promise<Row[]> => {
  const out = (await run('/usr/bin/sqlite3', ['-json', dbPath, sql])).trim()
  return out ? (JSON.parse(out) as Row[]) : []
}
const keychainFor = (service: string, account: string) => async (): Promise<string> => {
  try { return (await run('/usr/bin/security', ['find-generic-password', '-w', '-s', service, '-a', account])).replace(/\n$/, '') } catch { throw new ChromeRefused(KEYCHAIN_DENIED) }
}

/** `.api.github.com` -> `github.com`; `foo.co.uk` -> `foo.co.uk`; `a.github.io` stays `a.github.io` (public suffix list subset: packages/protocol/src/psl.ts). */
export const siteOf = registrableDomain
/** A cookie host belongs to `site` when it is the site or a subdomain of it. Never a substring. */
export const hostMatches = (hostKey: string, site: string): boolean => {
  const h = hostKey.replace(/^\./, '').toLowerCase()
  return h === site || h.endsWith(`.${site}`)
}

export { deriveKey, decryptValue }

const SAMESITE: Record<number, ChromeCookie['sameSite']> = { 0: 'None', 1: 'Lax', 2: 'Strict' }
const num = (v: unknown): number => Number(v) || 0

export function createChrome(o: ChromeOpts = {}) {
  const chromeDir = o.root ?? chromeRoot()
  const sqlite = o.sqlite ?? defaultSqlite
  const now = o.now ?? Date.now
  const tmpRoot = o.tmp ?? tmpdir()
  void sweepTemp(tmpRoot, 60_000).catch(() => {}) // at daemon start nothing of ours is running: anything older than a minute is a leftover

  /** Chrome, or another Chromium browser a request names (Brave, Edge, Arc...). Firefox and Safari are the owner's own import only. */
  const target = (browser?: string) => {
    if (!browser || browser === 'chrome') return { root: chromeDir, keychain: o.keychain ?? keychainFor('Chrome Safe Storage', 'Chrome'), flat: false, name: 'Chrome' }
    const s = browserSource(browser)
    if (!s || s.engine !== 'chromium' || !s.keychain) throw new ChromeRefused('That browser cannot be imported from.')
    return { root: o.browserRoot?.(s.id) ?? join(homedir(), 'Library', ...s.lib), keychain: o.keychain ?? keychainFor(s.keychain.service, s.keychain.account), flat: !!s.flat, name: s.name }
  }
  const profiles = async (root = chromeDir, flat = false): Promise<ChromeProfile[]> => {
    if (flat) return [{ dir: 'Default', name: 'Default' }]
    try {
      const cache = (JSON.parse(await readFile(join(root, 'Local State'), 'utf8')) as { profile?: { info_cache?: Record<string, { name?: string }> } }).profile?.info_cache ?? {}
      const list = Object.entries(cache).filter(([dir]) => PROFILE_RE.test(dir)).map(([dir, v]) => ({ dir, name: String(v?.name || dir).slice(0, 80) }))
      if (list.length) return list.sort((a, b) => (a.dir === 'Default' ? -1 : b.dir === 'Default' ? 1 : a.dir.localeCompare(b.dir, 'en', { numeric: true })))
    } catch { /* no Local State: fall through to Default */ }
    return [{ dir: 'Default', name: 'Default' }]
  }

  /** Copy the (locked) db and its `-wal` to a private temp dir, run `fn` on the copy, and always delete it. */
  const withCopy = async <T>(t: ReturnType<typeof target>, profile: string | undefined, fn: (db: string) => Promise<T>): Promise<T> => {
    const dir = profile ?? 'Default'
    if (!PROFILE_RE.test(dir)) throw new ChromeRefused(`That is not a ${t.name} profile folder.`)
    const base = t.flat ? t.root : join(t.root, dir)
    const src = await (async () => {
      for (const p of [join(base, 'Network', 'Cookies'), join(base, 'Cookies')]) if (await stat(p).then((s) => s.isFile(), () => false)) return p
      throw new ChromeRefused(`${t.name} has no cookies for that profile.`)
    })()
    void sweepTemp(tmpRoot, 10 * 60_000).catch(() => {})
    const tmp = await mkdtemp(join(tmpRoot, TMP_PREFIX), { encoding: 'utf8' }) // a new directory per request
    try {
      await chmod(tmp, 0o700) // mkdtemp already makes it owner-only; stated so it does not depend on that
      const db = join(tmp, 'Cookies')
      await copyFile(src, db)
      await copyFile(`${src}-wal`, `${db}-wal`).catch(() => {}) // only present while Chrome is running
      return await fn(db)
    } finally { await rm(tmp, { recursive: true, force: true }) }
  }

  return {
    profiles,

    /** Sites Chrome has cookies for. No values, no decryption, no Keychain. */
    async origins(profile?: string, browser?: string): Promise<{ profiles: ChromeProfile[]; origins: ChromeOrigin[] }> {
      const t = target(browser)
      const rows = await withCopy(t, profile, (db) => sqlite(db, 'SELECT host_key, count(*) AS n, max(last_access_utc) AS used FROM cookies GROUP BY host_key'))
      const sites = new Map<string, ChromeOrigin>()
      for (const r of rows) {
        const host = String(r.host_key ?? '').replace(/^\./, '').toLowerCase()
        if (!host) continue
        if (isPublicSuffix(host)) continue // a cookie on `github.io` itself belongs to no single site
        const site = siteOf(host)
        const s = sites.get(site) ?? sites.set(site, { site, cookies: 0, lastUsed: 0, hosts: [] }).get(site)!
        s.cookies += num(r.n)
        const used = num(r.used)
        s.lastUsed = Math.max(s.lastUsed, used ? Math.round(used / 1000 - WIN_EPOCH_S * 1000) : 0)
        if (s.hosts.length < 20 && !s.hosts.includes(host)) s.hosts.push(host)
      }
      return { profiles: await profiles(t.root, t.flat), origins: [...sites.values()].sort((a, b) => b.lastUsed - a.lastUsed || a.site.localeCompare(b.site)) }
    },

    /** Decrypts only the cookies of `origins` (sites, as `origins()` names them). Asks the Keychain, so macOS prompts. */
    async cookies(origins: string[], profile?: string, browser?: string): Promise<{ cookies: ChromeCookie[]; skipped: Record<string, number> }> {
      if (!origins.length) throw new ChromeRefused('No sites were chosen.')
      if (origins.length > MAX_ORIGINS) throw new ChromeRefused(`At most ${MAX_ORIGINS} sites at a time.`)
      const wanted = [...new Set(origins.map((s) => s.toLowerCase()))]
      if (wanted.some(isPublicSuffix)) throw new ChromeRefused('That is a shared domain, not one site.')
      const t = target(browser)
      const { rows, version } = await withCopy(t, profile, async (db) => ({
        rows: await sqlite(db, 'SELECT host_key, name, value, hex(encrypted_value) AS enc, path, expires_utc, is_secure, is_httponly, samesite FROM cookies'),
        version: num((await sqlite(db, "SELECT value FROM meta WHERE key = 'version'").catch(() => []))[0]?.value),
      }))
      const mine = rows.filter((r) => wanted.some((w) => hostMatches(String(r.host_key ?? ''), w)))
      if (mine.length > MAX_COOKIES) throw new ChromeRefused(`Those sites have more than ${MAX_COOKIES} cookies. Choose fewer sites.`)
      const key = deriveKey(await t.keychain().catch(() => { throw new ChromeRefused(KEYCHAIN_DENIED) }))
      const skipped: Record<string, number> = {}
      const out: ChromeCookie[] = []
      const nowS = now() / 1000
      for (const r of mine) {
        const host = String(r.host_key)
        const site = wanted.find((w) => hostMatches(host, w))!
        const skip = () => void (skipped[site] = (skipped[site] ?? 0) + 1)
        const exp = num(r.expires_utc)
        const expires = exp ? exp / 1e6 - WIN_EPOCH_S : undefined
        if (expires !== undefined && expires <= nowS) continue // already expired: not worth a count
        const enc = Buffer.from(String(r.enc ?? ''), 'hex')
        const plain = enc.length ? decryptValue(key, enc, host, version) : String(r.value ?? '')
        if (plain === undefined || plain === '') { skip(); continue }
        out.push({
          host, name: String(r.name), value: plain, path: String(r.path || '/'), secure: !!num(r.is_secure), httpOnly: !!num(r.is_httponly),
          sameSite: SAMESITE[num(r.samesite)] ?? 'unspecified', ...(expires !== undefined ? { expires: Math.floor(expires) } : {}),
        })
      }
      if (JSON.stringify(out).length > MAX_RESPONSE_BYTES) throw new ChromeRefused('Those sites hold too much data. Choose fewer sites.')
      return { cookies: out, skipped }
    },
  }
}
export type Chrome = ReturnType<typeof createChrome>
