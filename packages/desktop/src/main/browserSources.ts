// Other browsers' cookies for the owner's import: Firefox and Zen (cookies.sqlite, not encrypted) and Safari (Cookies.binarycookies, needs Full Disk Access).
// Electron-free and pure where it can be; the file and sqlite readers are injected. Design after T3 Code's BrowserImport (MIT), code is ours.
import { BROWSER_SOURCES, browserSource, type BrowserSource, type BrowserSourceId, type ChromeCookie, type OwnerProfile, type OwnerSource } from '@boathouse/protocol'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

type Row = Record<string, unknown>
const num = (v: unknown): number => Number(v) || 0
const text = (v: unknown, max = 500): string => String(v ?? '').slice(0, max)
export const NEEDS_FDA = 'Safari is protected by macOS. Give Tabs Full Disk Access in System Settings > Privacy & Security, then try again.'

/** Where one browser's profiles can be: one folder on macOS and Windows; on Linux the package's, snap's and flatpak's. */
export function rootsOf(s: BrowserSource, home = homedir(), platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'win32') return s.win ? [join((s.win.roaming ? env.APPDATA : env.LOCALAPPDATA) || join(home, 'AppData', s.win.roaming ? 'Roaming' : 'Local'), ...s.win.dir)] : []
  if (platform !== 'linux') return [join(home, 'Library', ...s.lib)]
  const config = env.XDG_CONFIG_HOME?.startsWith('/') ? env.XDG_CONFIG_HOME : join(home, '.config')
  return (s.linux?.roots ?? []).map((r) => (r.startsWith('.config/') ? join(config, r.slice(8)) : join(home, r)))
}
/** The one that holds profiles (on Linux an empty leftover folder must not hide a snap or flatpak install). ponytail: the first such install only. */
function liveRoot(s: BrowserSource, home: string, exists: (p: string) => boolean, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string | undefined {
  const marker = platform === 'darwin' ? '' : s.engine === 'firefox' ? 'profiles.ini' : 'Local State'
  return rootsOf(s, home, platform, env).find((r) => exists(marker ? join(r, marker) : r))
}
/** The folder holding a browser's profiles, or a test's override. */
export const rootOf = (s: BrowserSource, home = homedir(), exists: (p: string) => boolean = existsSync, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string =>
  liveRoot(s, home, exists, platform, env) ?? rootsOf(s, home, platform, env)[0] ?? join(home, 'Library', ...s.lib)
/** Browsers found on this computer (their data folder exists). */
export const installedSources = (home = homedir(), exists: (p: string) => boolean = existsSync, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): OwnerSource[] =>
  BROWSER_SOURCES.filter((s) => liveRoot(s, home, exists, platform, env)).map(({ id, name, engine }) => ({ id, name, engine }))

/** Firefox-style profiles.ini: only [ProfileN] blocks are profiles (Install* blocks only pick a default). `dir` is the path under the root; absolute paths are refused. */
export function parseFirefoxProfiles(ini: string): OwnerProfile[] {
  const out: OwnerProfile[] = []
  let cur: { name?: string; path?: string; rel?: string } | null = null
  const flush = () => {
    if (cur?.path && (cur.rel === undefined || cur.rel === '1') && !cur.path.startsWith('/') && !cur.path.split('/').includes('..')) out.push({ dir: cur.path, name: text(cur.name || cur.path.split('/').pop(), 80) })
    cur = null
  }
  for (const raw of ini.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) { flush(); cur = /^\[Profile\d+\]$/i.test(line) ? {} : null; continue }
    const m = cur && /^(Name|Path|IsRelative)=(.*)$/i.exec(line)
    if (m && cur) { const k = m[1]!.toLowerCase(); if (k === 'name') cur.name = m[2]; else if (k === 'path') cur.path = m[2]; else cur.rel = m[2] }
  }
  flush()
  return out
}

/** Profiles of a Firefox-engine browser (profiles.ini) or Safari's single profile. */
export function otherProfiles(s: BrowserSource, root: string): OwnerProfile[] {
  if (s.engine === 'safari') return [{ dir: 'Default', name: 'Safari' }]
  try { return parseFirefoxProfiles(readFileSync(join(root, 'profiles.ini'), 'utf8')) } catch { return [] }
}

/** Schema 16+ keeps expiry in milliseconds, older in seconds. */
const FIREFOX_MS_SCHEMA = 16
const FF_SAMESITE: Record<number, ChromeCookie['sameSite']> = { 1: 'Lax', 2: 'Strict' } // 0 (None) and unknown stay unspecified: None would widen scope
export function firefoxCookies(rows: Row[], schema: number, nowS: number): ChromeCookie[] {
  const out: ChromeCookie[] = []
  for (const r of rows) {
    const exp = num(r.expiry)
    const expires = exp > 0 ? Math.floor(schema >= FIREFOX_MS_SCHEMA ? exp / 1000 : exp) : undefined
    if (expires !== undefined && expires <= nowS) continue
    const value = text(r.value, 1 << 16)
    if (!value) continue
    out.push({ host: text(r.host, 253), name: text(r.name), value, path: text(r.path || '/'), secure: !!num(r.isSecure), httpOnly: !!num(r.isHttpOnly), sameSite: r.sameSite == null ? 'unspecified' : FF_SAMESITE[num(r.sameSite)] ?? 'unspecified', ...(expires !== undefined ? { expires } : {}) })
  }
  return out
}
export const FIREFOX_COOKIE_SQL = "SELECT host, name, value, path, expiry, isSecure, isHttpOnly, sameSite FROM moz_cookies WHERE originAttributes = ''" // containers and private windows would collapse into one session

const APPLE_EPOCH_S = 978_307_200
const cstr = (b: Buffer, at: number): string => { const e = b.indexOf(0, at); return b.toString('utf8', at, e === -1 ? b.length : e) }
/** Safari's Cookies.binarycookies. Throws on a file whose pages or records do not add up. */
export function parseBinaryCookies(buf: Buffer, nowS: number): ChromeCookie[] {
  const bad = () => { throw new Error('Safari cookies could not be read.') }
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'cook') bad()
  const pages = buf.readUInt32BE(4)
  if (8 + pages * 4 > buf.length) bad()
  const out: ChromeCookie[] = []
  let at = 8 + pages * 4
  for (let i = 0; i < pages; i++) {
    const size = buf.readUInt32BE(8 + i * 4)
    if (size < 12 || at + size > buf.length) bad()
    const page = buf.subarray(at, at + size)
    at += size
    const n = page.readUInt32LE(4)
    if (12 + n * 4 > page.length) bad()
    for (let c = 0; c < n; c++) {
      const start = page.readUInt32LE(8 + c * 4)
      if (start < 12 + n * 4 || start + 56 > page.length) bad()
      const len = page.readUInt32LE(start)
      if (len < 56 || start + len > page.length) bad()
      const rec = page.subarray(start, start + len)
      const offs = [16, 20, 24, 28].map((o) => rec.readUInt32LE(o))
      if (offs.some((o) => o < 56 || o >= rec.length)) bad()
      const flags = rec.readUInt32LE(8)
      const [host, name, path, value] = offs.map((o) => cstr(rec, o)) as [string, string, string, string]
      const exp = rec.readDoubleLE(40)
      const expires = exp > 0 ? Math.floor(exp) + APPLE_EPOCH_S : undefined
      if (!host || !name || !value || (expires !== undefined && expires <= nowS)) continue
      out.push({ host, name, value, path: path || '/', secure: !!(flags & 1), httpOnly: !!(flags & 4), sameSite: 'unspecified', ...(expires !== undefined ? { expires } : {}) })
    }
  }
  return out
}
export const isPermissionDenied = (e: unknown): boolean => (e as { code?: string } | null)?.code === 'EPERM'

/** A real-root-or-override for each browser. Chrome keeps BOATHOUSE_CHROME_ROOT; under BOATHOUSE_E2E=1 no other browser is ever read for real. */
export function sourceRoot(id: BrowserSourceId | undefined, chromeOverride: string | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!id || id === 'chrome') return chromeOverride
  return env.BOATHOUSE_E2E === '1' ? join(env.TMPDIR || '/tmp', `boathouse-e2e-no-${id}`) : undefined
}
export { browserSource }
