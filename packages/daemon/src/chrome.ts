import { execFile } from 'node:child_process'
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { chmod, copyFile, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { isPublicSuffix, registrableDomain, type ChromeCookie, type ChromeOrigin, type ChromeProfile } from '@boathouse/protocol'

/**
 * The only code that touches Chrome's cookie database and the macOS Keychain. Nothing here is written anywhere: the key and every
 * plaintext value live in local variables for one request. Callers log counts and site names only.
 */
export const MAX_ORIGINS = 50
export const MAX_COOKIES = 5_000
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
export const KEYCHAIN_DENIED = 'Keychain access was denied.'
const WIN_EPOCH_S = 11_644_473_600
const TMP_PREFIX = 'boathouse-chrome-'
const PROFILE_RE = /^(Default|Profile \d{1,3})$/

export class ChromeRefused extends Error {}

type Row = Record<string, unknown>
export interface ChromeOpts {
  /** `~/Library/Application Support/Google/Chrome`; injectable for tests. */
  root?: string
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
const defaultKeychain = async (): Promise<string> => {
  try { return (await run('/usr/bin/security', ['find-generic-password', '-w', '-s', 'Chrome Safe Storage', '-a', 'Chrome'])).replace(/\n$/, '') } catch { throw new ChromeRefused(KEYCHAIN_DENIED) }
}

/** `.api.github.com` -> `github.com`; `foo.co.uk` -> `foo.co.uk`; `a.github.io` stays `a.github.io` (public suffix list subset: packages/protocol/src/psl.ts). */
export const siteOf = registrableDomain
/** A cookie host belongs to `site` when it is the site or a subdomain of it. Never a substring. */
export const hostMatches = (hostKey: string, site: string): boolean => {
  const h = hostKey.replace(/^\./, '').toLowerCase()
  return h === site || h.endsWith(`.${site}`)
}

/** Chrome's cookie encryption on macOS: PBKDF2-SHA1 of the Keychain password, AES-128-CBC with a 16-space IV, `v10` prefix. */
export const deriveKey = (password: string): Buffer => pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')

/** The plaintext, or undefined when it cannot be read (v11/unknown prefix, bad padding, host hash mismatch). */
export function decryptValue(key: Buffer, enc: Buffer, hostKey: string, dbVersion: number): string | undefined {
  if (enc.length < 3 + 16 || enc.subarray(0, 3).toString('latin1') !== 'v10') return undefined
  try {
    const d = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20))
    let plain = Buffer.concat([d.update(enc.subarray(3)), d.final()])
    if (dbVersion >= 24) {
      if (plain.length < 32 || !plain.subarray(0, 32).equals(createHash('sha256').update(hostKey).digest())) return undefined
      plain = plain.subarray(32)
    }
    return plain.toString('utf8')
  } catch { return undefined }
}

const SAMESITE: Record<number, ChromeCookie['sameSite']> = { 0: 'None', 1: 'Lax', 2: 'Strict' }
const num = (v: unknown): number => Number(v) || 0

export function createChrome(o: ChromeOpts = {}) {
  const root = o.root ?? chromeRoot()
  const keychain = o.keychain ?? defaultKeychain
  const sqlite = o.sqlite ?? defaultSqlite
  const now = o.now ?? Date.now
  const tmpRoot = o.tmp ?? tmpdir()
  void sweepTemp(tmpRoot, 60_000).catch(() => {}) // at daemon start nothing of ours is running: anything older than a minute is a leftover

  const profiles = async (): Promise<ChromeProfile[]> => {
    try {
      const cache = (JSON.parse(await readFile(join(root, 'Local State'), 'utf8')) as { profile?: { info_cache?: Record<string, { name?: string }> } }).profile?.info_cache ?? {}
      const list = Object.entries(cache).filter(([dir]) => PROFILE_RE.test(dir)).map(([dir, v]) => ({ dir, name: String(v?.name || dir).slice(0, 80) }))
      if (list.length) return list.sort((a, b) => (a.dir === 'Default' ? -1 : b.dir === 'Default' ? 1 : a.dir.localeCompare(b.dir, 'en', { numeric: true })))
    } catch { /* no Local State: fall through to Default */ }
    return [{ dir: 'Default', name: 'Default' }]
  }

  /** Copy the (locked) db and its `-wal` to a private temp dir, run `fn` on the copy, and always delete it. */
  const withCopy = async <T>(profile: string | undefined, fn: (db: string) => Promise<T>): Promise<T> => {
    const dir = profile ?? 'Default'
    if (!PROFILE_RE.test(dir)) throw new ChromeRefused('That is not a Chrome profile folder.')
    const src = await (async () => {
      for (const p of [join(root, dir, 'Network', 'Cookies'), join(root, dir, 'Cookies')]) if (await stat(p).then((s) => s.isFile(), () => false)) return p
      throw new ChromeRefused('Chrome has no cookies for that profile.')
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
    async origins(profile?: string): Promise<{ profiles: ChromeProfile[]; origins: ChromeOrigin[] }> {
      const rows = await withCopy(profile, (db) => sqlite(db, 'SELECT host_key, count(*) AS n, max(last_access_utc) AS used FROM cookies GROUP BY host_key'))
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
      return { profiles: await profiles(), origins: [...sites.values()].sort((a, b) => b.lastUsed - a.lastUsed || a.site.localeCompare(b.site)) }
    },

    /** Decrypts only the cookies of `origins` (sites, as `origins()` names them). Asks the Keychain, so macOS prompts. */
    async cookies(origins: string[], profile?: string): Promise<{ cookies: ChromeCookie[]; skipped: Record<string, number> }> {
      if (!origins.length) throw new ChromeRefused('No sites were chosen.')
      if (origins.length > MAX_ORIGINS) throw new ChromeRefused(`At most ${MAX_ORIGINS} sites at a time.`)
      const wanted = [...new Set(origins.map((s) => s.toLowerCase()))]
      if (wanted.some(isPublicSuffix)) throw new ChromeRefused('That is a shared domain, not one site.')
      const { rows, version } = await withCopy(profile, async (db) => ({
        rows: await sqlite(db, 'SELECT host_key, name, value, hex(encrypted_value) AS enc, path, expires_utc, is_secure, is_httponly, samesite FROM cookies'),
        version: num((await sqlite(db, "SELECT value FROM meta WHERE key = 'version'").catch(() => []))[0]?.value),
      }))
      const mine = rows.filter((r) => wanted.some((w) => hostMatches(String(r.host_key ?? ''), w)))
      if (mine.length > MAX_COOKIES) throw new ChromeRefused(`Those sites have more than ${MAX_COOKIES} cookies. Choose fewer sites.`)
      const key = deriveKey(await keychain().catch(() => { throw new ChromeRefused(KEYCHAIN_DENIED) }))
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
