import Database from 'better-sqlite3'
import JSZip from 'jszip'
import zlib from 'node:zlib'

/**
 * Read-only looks inside files the Files viewer cannot render itself: archives, SQLite databases and EPUB books. Everything runs on the
 * server on bytes already in the blob store, with caps on file size, entry count and what one entry may inflate to.
 */
export const INSPECT_MAX = 64 * 1024 * 1024
export const ENTRY_MAX = 1024 * 1024
export const PAGE = 50
const LIST_MAX = 5000
const IMG: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

export type InspectKind = 'archive' | 'sqlite' | 'epub' | 'font' | 'audio'
const ext = (n: string) => /\.([a-z0-9]+)$/i.exec(n)?.[1]?.toLowerCase() ?? ''
export function inspectKind(name: string): InspectKind | undefined {
  const e = ext(name)
  if (e === 'epub') return 'epub'
  if (['zip', 'jar', 'tar', 'gz', 'tgz'].includes(e)) return 'archive'
  if (['sqlite', 'sqlite3', 'db'].includes(e)) return 'sqlite'
  if (['woff', 'woff2', 'ttf', 'otf'].includes(e)) return 'font'
  if (['mp3', 'm4a', 'wav', 'ogg', 'oga', 'flac', 'aac'].includes(e)) return 'audio'
  return undefined
}

export interface ArchiveEntry { name: string; size: number; dir: boolean; modified?: number }
const tarOct = (b: Buffer, o: number, n: number) => parseInt(b.toString('latin1', o, o + n).replace(/\0.*$/, '').trim() || '0', 8) || 0

/** Header walk only: a tar is never unpacked to list it. `data` gives the offset of each entry's bytes for a later read. */
function tarEntries(b: Buffer): (ArchiveEntry & { at: number })[] {
  const out: (ArchiveEntry & { at: number })[] = []
  let long = ''
  for (let p = 0; p + 512 <= b.length && out.length < LIST_MAX;) {
    if (!b.subarray(p, p + 512).some((x) => x !== 0)) break
    const size = tarOct(b, p + 124, 12), type = String.fromCharCode(b[p + 156] || 48)
    const prefix = b.toString('utf8', p + 345, p + 500).replace(/\0.*$/, '')
    let name = b.toString('utf8', p + 0, p + 100).replace(/\0.*$/, '')
    if (prefix) name = `${prefix}/${name}`
    if (type === 'L') long = b.toString('utf8', p + 512, p + 512 + size).replace(/\0.*$/, '')
    else if (type !== 'x' && type !== 'g') {
      if (long) { name = long; long = '' }
      out.push({ name: name.replace(/\/$/, ''), size, dir: type === '5', modified: tarOct(b, p + 136, 12) * 1000, at: p + 512 })
    }
    p += 512 + Math.ceil(size / 512) * 512
  }
  return out
}
const isTar = (b: Buffer) => b.length >= 512 && b.toString('latin1', 257, 262) === 'ustar'

/** Unwrap a .gz/.tgz once. Returns the tar bytes, or the single inner file for a plain .gz. */
function gunzip(b: Buffer, name: string): { bytes: Buffer; inner: string } {
  const bytes = zlib.gunzipSync(b, { maxOutputLength: INSPECT_MAX })
  return { bytes, inner: name.replace(/\.(gz|tgz)$/i, '') }
}

async function open(bytes: Buffer, name: string) {
  const e = ext(name)
  if (e === 'zip' || e === 'jar' || e === 'epub') {
    const z = await JSZip.loadAsync(bytes)
    return { zip: z as JSZip }
  }
  const t = e === 'gz' || e === 'tgz' ? gunzip(bytes, name) : { bytes, inner: name }
  if (isTar(t.bytes)) return { tar: t.bytes }
  if (e === 'gz' || e === 'tgz') return { single: t.bytes, inner: t.inner }
  throw new Error("That file isn't a readable archive")
}

export async function listArchive(bytes: Buffer, name: string): Promise<{ entries: ArchiveEntry[]; truncated: boolean }> {
  const a = await open(bytes, name)
  let entries: ArchiveEntry[]
  if (a.zip) entries = Object.values(a.zip.files).slice(0, LIST_MAX + 1).map((f) => ({ name: f.name.replace(/\/$/, ''), size: (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0, dir: f.dir, modified: f.date?.getTime() }))
  else if (a.tar) entries = tarEntries(a.tar).map(({ at: _at, ...e }) => e)
  else entries = [{ name: a.inner!, size: a.single!.length, dir: false }]
  return { entries: entries.slice(0, LIST_MAX), truncated: entries.length > LIST_MAX }
}

export type EntryRead = { kind: 'text'; text: string } | { kind: 'image'; mediaType: string; base64: string } | { kind: 'none'; reason: string }
export async function readEntry(bytes: Buffer, name: string, entry: string): Promise<EntryRead> {
  const a = await open(bytes, name)
  let data: Buffer | undefined
  if (a.zip) {
    const f = a.zip.file(entry)
    if (!f) throw new Error('No such entry')
    const size = (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
    if (size > ENTRY_MAX) return { kind: 'none', reason: 'Larger than 1 MB' }
    data = await f.async('nodebuffer')
  } else if (a.tar) {
    const t = tarEntries(a.tar).find((x) => x.name === entry && !x.dir)
    if (!t) throw new Error('No such entry')
    if (t.size > ENTRY_MAX) return { kind: 'none', reason: 'Larger than 1 MB' }
    data = a.tar.subarray(t.at, t.at + t.size)
  } else data = a.single!.length > ENTRY_MAX ? undefined : a.single
  if (!data) return { kind: 'none', reason: 'Larger than 1 MB' }
  const mt = IMG[ext(entry)]
  if (mt) return { kind: 'image', mediaType: mt, base64: data.toString('base64') }
  if (data.includes(0)) return { kind: 'none', reason: 'Binary file' }
  return { kind: 'text', text: data.toString('utf8') }
}

const cell = (v: unknown): string | number | null =>
  v === null ? null : typeof v === 'number' ? v : typeof v === 'bigint' ? v.toString()
  : Buffer.isBuffer(v) ? `<blob ${v.length} bytes>` : String(v).length > 200 ? `${String(v).slice(0, 200)}…` : String(v)

export interface SqlitePage { tables: string[]; table: string; columns: string[]; rows: (string | number | null)[][]; total: number; page: number }
/** The database is opened from memory, read-only; the table name must be one the file itself lists (it is quoted into the query). */
export function sqlitePage(bytes: Buffer, table?: string, page = 0): SqlitePage {
  const db = new Database(bytes, { readonly: true })
  try {
    const tables = (db.prepare("select name from sqlite_master where type in ('table','view') and name not like 'sqlite_%' order by name").all() as { name: string }[]).map((r) => r.name)
    const t = table && tables.includes(table) ? table : tables[0]
    if (!t) return { tables, table: '', columns: [], rows: [], total: 0, page: 0 }
    const q = `"${t.replace(/"/g, '""')}"`
    const p = Math.max(0, Math.floor(page) || 0)
    const rows = db.prepare(`select * from ${q} limit ${PAGE} offset ${p * PAGE}`).raw().all() as unknown[][]
    const columns = (db.prepare(`pragma table_info(${q})`).all() as { name: string }[]).map((c) => c.name)
    const total = (db.prepare(`select count(*) n from ${q}`).get() as { n: number }).n
    return { tables, table: t, columns, rows: rows.map((r) => r.map(cell)), total, page: p }
  } finally { db.close() }
}

export interface EpubBook { chapters: { href: string; title: string }[]; chapter: number; html: string }
const strip = (h: string) => h
  .replace(/<(script|style|iframe|object|embed|link|meta|base)\b[\s\S]*?(<\/\1>|$)/gi, '')
  .replace(/<(script|iframe|object|embed|link|meta|base)\b[^>]*>/gi, '')
  .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/\s(src|href|xlink:href)\s*=\s*("\s*(?!data:|#)[^"]*"|'\s*(?!data:|#)[^']*')/gi, '')
/** Spine order from the OPF; the chapter body is stripped of scripts, styles and every external reference before the client frames it. */
export async function epubChapter(bytes: Buffer, index = 0): Promise<EpubBook> {
  const z = await JSZip.loadAsync(bytes)
  const rd = async (p: string) => { const f = z.file(p); if (!f) throw new Error('Not a readable EPUB'); return f.async('string') }
  const opfPath = /full-path="([^"]+)"/.exec(await rd('META-INF/container.xml'))?.[1]
  if (!opfPath) throw new Error('Not a readable EPUB')
  const opf = await rd(opfPath), dir = opfPath.includes('/') ? opfPath.replace(/[^/]*$/, '') : ''
  const manifest = new Map<string, string>()
  for (const m of opf.matchAll(/<item\b[^>]*>/g)) {
    const id = /\bid="([^"]+)"/.exec(m[0])?.[1], href = /\bhref="([^"]+)"/.exec(m[0])?.[1]
    if (id && href) manifest.set(id, decodeURIComponent(href))
  }
  const chapters = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map((m) => manifest.get(m[1]!)).filter((h): h is string => !!h).slice(0, 500)
    .map((href, i) => ({ href: dir + href, title: `Chapter ${i + 1}` }))
  if (!chapters.length) throw new Error('This EPUB has no chapters')
  const n = Math.min(Math.max(0, Math.floor(index) || 0), chapters.length - 1)
  const f = z.file(chapters[n]!.href)
  if (!f) throw new Error('Chapter missing from the EPUB')
  const raw = await f.async('string')
  const title = /<title>([^<]+)<\/title>/i.exec(raw)?.[1]?.trim()
  if (title) chapters[n]!.title = title
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(raw)?.[1] ?? raw
  return { chapters, chapter: n, html: strip(body).slice(0, 2 * 1024 * 1024) }
}
