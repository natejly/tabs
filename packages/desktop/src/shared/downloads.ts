// Pure half of the owner's Downloads list (main/downloads.ts wires it to Electron): tests load this directly.
import type { DownloadPrefs, DownloadRow, DownloadState } from '@boathouse/protocol'

/** The in-memory partition the "open in browser" tab uses: no cookies, never the web partition's. */
export const DL_PARTITION = 'dlview'
export const DL_SCHEME = 'tabsdl'
export const DL_MAX = 200

export interface DownloadEntry {
  /** From a Private profile: kept in memory only, never saved to downloads.json. */
  private?: true
  id: string
  name: string
  /** Absolute path in the Downloads folder. Never sent to the renderer. */
  path: string
  /** Address the file came from (http(s) or blob:); only its host is shown. */
  url: string
  mime: string
  received: number
  total: number
  /** ms since epoch: started, ended (0 while running). */
  started: number
  ended: number
  state: DownloadState
  /** Saved where the owner chose in a Save panel ("Ask where to save"): the open check then uses that folder, not Downloads. */
  asked?: boolean
}

const ABS = /^([\\/]|[A-Za-z]:[\\/])/
const baseOf = (p: string): string => p.split(/[\\/]/).pop() ?? ''
const dirOf = (p: string): string => { const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')); return i > 0 ? p.slice(0, i) : p.slice(0, i + 1) }
const STATES: DownloadState[] = ['progress', 'done', 'failed', 'cancelled', 'deleted']
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const str = (v: unknown, max = 2048): string => (typeof v === 'string' ? v.slice(0, max) : '')

/** The saved JSON, defensively: bad rows dropped, a download that was running when the app quit is a failed one, newest first, capped. */
export function parseList(raw: unknown): DownloadEntry[] {
  const rows = Array.isArray((raw as { items?: unknown })?.items) ? (raw as { items: unknown[] }).items : []
  const out: DownloadEntry[] = []
  const seen = new Set<string>()
  for (const r of rows as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue
    const id = str(r['id'], 64), path = str(r['path'], 4096), name = str(r['name'], 255)
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id) || seen.has(id) || !ABS.test(path) || !name) continue
    const st = STATES.includes(r['state'] as DownloadState) ? (r['state'] as DownloadState) : 'failed'
    seen.add(id)
    out.push({ id, name, path, url: str(r['url']), mime: str(r['mime'], 128), received: num(r['received']), total: num(r['total']), started: num(r['started']), ended: num(r['ended']), state: st === 'progress' ? 'failed' : st, ...(r['asked'] === true ? { asked: true } : {}) })
  }
  return capList(out.sort((a, b) => b.started - a.started))
}
/** Newest first, at most DL_MAX; a running download is never the one that falls off. */
export function capList(list: DownloadEntry[]): DownloadEntry[] {
  if (list.length <= DL_MAX) return list
  const keep = new Set<string>()
  for (const e of list) if (e.state === 'progress') keep.add(e.id)
  for (const e of list) if (keep.size < DL_MAX) keep.add(e.id)
  return list.filter((e) => keep.has(e.id))
}
/** A finished file that is no longer on disk reads "Deleted" (the row stays until removed). */
export const markMissing = (list: DownloadEntry[], exists: (path: string) => boolean): DownloadEntry[] =>
  list.map((e) => (e.state === 'done' && !exists(e.path) ? { ...e, state: 'deleted' as const } : e))

export interface FileIo { realpath(p: string): string; isFile(p: string): boolean }
/**
 * The id -> path rule for opening, revealing and viewing a download. The path comes from main's own list, never from the renderer. Refused unless the entry is done, the
 * file is a regular file (not a symlink: its real path is itself) and it sits directly in the real Downloads folder.
 */
export function resolveDownload(list: DownloadEntry[], id: unknown, dir: string, io: FileIo): string | null {
  const e = typeof id === 'string' ? list.find((x) => x.id === id) : undefined
  if (!e || e.state !== 'done') return null
  try {
    const home = io.realpath(e.asked ? dirOf(e.path) : dir) // a file the owner placed with the Save panel is checked against the folder they chose
    const real = io.realpath(e.path)
    if (real !== `${home.replace(/[\\/]+$/, '')}${real.includes('\\') ? '\\' : '/'}${baseOf(e.path)}` || !io.isFile(real)) return null
    return real
  } catch { return null }
}

/**
 * Extensions "Open with default app" may hand to the OS: documents, pictures, audio and video, plain data. Everything else (no extension, scripts, installers, disk images, archives such as zip
 * which Archive Utility unpacks, .fileloc/.webloc links, profiles, the legacy binary Office types .doc/.xls/.ppt and every macro-enabled one (.docm, .xlsm, .pptm, templates, add-ins), html/svg which a browser would run;
 * Chrome's own dangerous-file list holds the same Office types) is Show in Finder only.
 */
const OPENABLE = new Set([
  'pdf', 'txt', 'md', 'csv', 'tsv', 'json', 'log', 'rtf', 'epub',
  'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'tif', 'tiff', 'heic',
  'mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'opus', 'aiff', 'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi',
])
export const extOf = (name: string): string => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : '' }
export const canOpenWithApp = (name: string): boolean => OPENABLE.has(extOf(name))

/** What "Open in browser" can show, by extension (never by what the server claimed). `csp` = a page that must run no script and reach no network. */
const VIEW: Record<string, { mime: string; csp?: true }> = {
  html: { mime: 'text/html; charset=utf-8', csp: true }, htm: { mime: 'text/html; charset=utf-8', csp: true }, xhtml: { mime: 'text/html; charset=utf-8', csp: true },
  svg: { mime: 'image/svg+xml', csp: true },
  pdf: { mime: 'application/pdf' },
  png: { mime: 'image/png' }, jpg: { mime: 'image/jpeg' }, jpeg: { mime: 'image/jpeg' }, gif: { mime: 'image/gif' }, webp: { mime: 'image/webp' }, avif: { mime: 'image/avif' }, bmp: { mime: 'image/bmp' }, ico: { mime: 'image/x-icon' },
  mp4: { mime: 'video/mp4' }, m4v: { mime: 'video/mp4' }, webm: { mime: 'video/webm' }, ogv: { mime: 'video/ogg' },
  mp3: { mime: 'audio/mpeg' }, wav: { mime: 'audio/wav' }, ogg: { mime: 'audio/ogg' }, m4a: { mime: 'audio/mp4' }, flac: { mime: 'audio/flac' }, opus: { mime: 'audio/ogg' },
}
const TEXT = new Set(['txt', 'md', 'log', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'toml', 'ini', 'css', 'ts', 'tsx', 'jsx', 'mjs', 'cjs', 'c', 'h', 'cpp', 'go', 'rs', 'java', 'swift', 'sql', 'diff', 'patch'])
/** The type to serve a file as in the viewer tab, or null when it cannot be shown (the tab is not offered). Text-like files are served as plain text, so they never run. */
export function viewType(name: string): { mime: string; csp: boolean } | null {
  const e = extOf(name)
  const v = VIEW[e]
  if (v) return { mime: v.mime, csp: !!v.csp }
  return TEXT.has(e) ? { mime: 'text/plain; charset=utf-8', csp: false } : null
}
/** Sent with every HTML/SVG download shown in the viewer: opaque origin, no scripts, forms, popups or network, only inline style and embedded images. */
export const VIEW_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:"

export const viewUrl = (id: string, name: string): string => `${DL_SCHEME}://f/${id}/${encodeURIComponent(name)}`
/** The id in a viewer address, else null (the only shape the viewer tab may load). */
export const viewIdOf = (url: string): string | null => /^tabsdl:\/\/f\/([A-Za-z0-9-]{1,64})(?:\/[^?#]*)?$/.exec(url)?.[1] ?? null

export const siteOf = (url: string): string => { try { return /^https?:$/.test(new URL(url).protocol) ? new URL(url).host.replace(/^www\./, '') : '' } catch { return '' } }
export const toRow = (e: DownloadEntry, o: { paused?: boolean; alwaysOpen?: readonly string[] } = {}): DownloadRow => {
  const { path: _p, asked: _a, ...rest } = e
  return { ...rest, paused: !!o.paused && e.state === 'progress', alwaysOpen: !!o.alwaysOpen?.includes(extOf(e.name)), site: siteOf(e.url), openable: e.state === 'done' && canOpenWithApp(e.name), viewable: e.state === 'done' && !!viewType(e.name), retryable: (e.state === 'failed' || e.state === 'cancelled') && /^https?:\/\//i.test(e.url) }
}

/** The saved download choices, defensively: only extensions the open allowlist accepts, lower-case, no repeats. */
export function parsePrefs(raw: unknown): DownloadPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = Array.isArray(r['alwaysOpen']) ? (r['alwaysOpen'] as unknown[]) : []
  const alwaysOpen = [...new Set(list.filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase()).filter((x) => OPENABLE.has(x)))]
  return { ask: r['ask'] === true, alwaysOpen }
}
/** "Always open files of this type" turned on or off for one extension (a type the allowlist refuses is never added). */
export function withType(p: DownloadPrefs, ext: string, on: boolean): DownloadPrefs {
  const e = ext.toLowerCase()
  const rest = p.alwaysOpen.filter((x) => x !== e)
  return { ...p, alwaysOpen: on && OPENABLE.has(e) ? [...rest, e] : rest }
}

/** What goes to downloads.json: a Private profile's downloads stay in memory. */
export const persistable = (l: readonly DownloadEntry[]): DownloadEntry[] => l.filter((e) => !e.private)

