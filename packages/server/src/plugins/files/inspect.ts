import Database from 'better-sqlite3'
import path from 'node:path'
import zlib from 'node:zlib'
import { bufferSource, listDiskImage, type ByteSource } from './dmg.js'
import { zipDirectory, zipReader, zipRead, type ZipEntry, type ZipFiles } from './zipcrypt.js'

/**
 * Read-only looks inside files the Files viewer cannot render itself: archives, SQLite databases and EPUB books. Everything runs on the
 * server on bytes already in the blob store, with caps on file size, entry count and what one entry may inflate to.
 */
export const INSPECT_MAX = 64 * 1024 * 1024
export const ENTRY_MAX = 1024 * 1024
export const PAGE = 50
const LIST_MAX = 5000
/** Headers one tar walk reads, long-name and extended-header blocks included. */
const TAR_HEADERS = 20_000
const IMG: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

export type InspectKind = 'archive' | 'sqlite' | 'epub' | 'font' | 'audio'
const ext = (n: string) => /\.([a-z0-9]+)$/i.exec(n)?.[1]?.toLowerCase() ?? ''
export function inspectKind(name: string): InspectKind | undefined {
  const e = ext(name)
  if (e === 'epub') return 'epub'
  if (['zip', 'jar', 'tar', 'gz', 'tgz', 'dmg'].includes(e)) return 'archive'
  if (['sqlite', 'sqlite3', 'db'].includes(e)) return 'sqlite'
  if (['woff', 'woff2', 'ttf', 'otf'].includes(e)) return 'font'
  if (['mp3', 'm4a', 'wav', 'ogg', 'oga', 'flac', 'aac'].includes(e)) return 'audio'
  return undefined
}

export interface ArchiveEntry { name: string; size: number; dir: boolean; modified?: number }
/** An octal header field, or 0: digits 0-7 only, so a sign, a base-256 size or text can never make a size negative or huge. */
const tarOct = (b: Buffer, o: number, n: number): number => { const t = b.toString('latin1', o, o + n).replace(/\0.*$/, '').trim(); return /^[0-7]{1,12}$/.test(t) ? parseInt(t, 8) : 0 }
/** A header whose bytes do not add up to its own checksum is not a tar header: the walk stops there. */
function tarHeaderOk(b: Buffer, p: number): boolean {
  const want = tarOct(b, p + 148, 8)
  let u = 0, g = 0
  for (let i = 0; i < 512; i++) { const x = i >= 148 && i < 156 ? 32 : b[p + i]!; u += x; g += x > 127 ? x - 256 : x }
  return want === u || want === g
}

/** Header walk only: a tar is never unpacked to list it. `data` gives the offset of each entry's bytes for a later read. Bounded: every step moves forward at least one block, a header must check out, and the number of headers read is capped. */
function tarEntries(b: Buffer): (ArchiveEntry & { at: number })[] {
  const out: (ArchiveEntry & { at: number })[] = []
  let long = ''
  for (let p = 0, headers = 0; p + 512 <= b.length && out.length < LIST_MAX && headers < TAR_HEADERS; headers++) {
    if (!b.subarray(p, p + 512).some((x) => x !== 0) || !tarHeaderOk(b, p)) break
    const size = tarOct(b, p + 124, 12), type = String.fromCharCode(b[p + 156] || 48)
    const prefix = b.toString('utf8', p + 345, p + 500).replace(/\0.*$/, '')
    let name = b.toString('utf8', p + 0, p + 100).replace(/\0.*$/, '')
    if (prefix) name = `${prefix}/${name}`
    if (type === 'L') long = b.toString('utf8', p + 512, p + 512 + Math.min(size, 4096)).replace(/\0.*$/, '')
    else if (type !== 'x' && type !== 'g') {
      if (long) { name = long; long = '' }
      out.push({ name: name.replace(/\/$/, ''), size, dir: type === '5', modified: tarOct(b, p + 136, 12) * 1000, at: p + 512 })
    }
    p += 512 + Math.ceil(size / 512) * 512 // size is never negative, so p grows by at least 512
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
  if (e === 'zip' || e === 'jar' || e === 'epub') return { enc: zipDirectory(bytes), bytes } // central directory only: nothing is inflated to list a zip
  const t = e === 'gz' || e === 'tgz' ? gunzip(bytes, name) : { bytes, inner: name }
  if (isTar(t.bytes)) return { tar: t.bytes }
  if (e === 'gz' || e === 'tgz') return { single: t.bytes, inner: t.inner }
  throw new Error("That file isn't a readable archive")
}

/** A password-protected zip is only listed once the password opens its first file; the listing itself names no secrets, but the prompt comes first as in T3. */
function zipPassword(enc: ZipEntry[], bytes: Buffer, password: string | undefined): void {
  const probe = enc.filter((x) => !x.dir && x.flags & 1).sort((a, b) => a.csize - b.csize)[0] // none when the zip is not protected
  if (probe) zipRead(bytes, probe, password, ENTRY_MAX)
}

export interface Listing { entries: ArchiveEntry[]; truncated: boolean; volume?: string }
export async function listArchive(bytes: Buffer | ByteSource, name: string, password?: string): Promise<Listing> {
  if (ext(name) === 'dmg') {
    const d = listDiskImage(Buffer.isBuffer(bytes) ? bufferSource(bytes) : bytes)
    return { entries: d.entries.slice(0, LIST_MAX), truncated: d.entries.length > LIST_MAX, volume: d.volume }
  }
  const buf = bytes as Buffer
  const a = await open(buf, name)
  let entries: ArchiveEntry[]
  if (a.enc) { zipPassword(a.enc, buf, password); entries = a.enc.slice(0, LIST_MAX + 1).map((f) => ({ name: f.name, size: f.size, dir: f.dir, modified: f.modified })) }
  else if (a.tar) entries = tarEntries(a.tar).map(({ at: _at, ...e }) => e)
  else entries = [{ name: a.inner!, size: a.single!.length, dir: false }]
  return { entries: entries.slice(0, LIST_MAX), truncated: entries.length > LIST_MAX }
}

export type EntryRead = { kind: 'text'; text: string } | { kind: 'image'; mediaType: string; base64: string } | { kind: 'none'; reason: string }
const classify = (data: Buffer, entry: string): EntryRead => {
  const mt = IMG[ext(entry)]
  if (mt) return { kind: 'image', mediaType: mt, base64: data.toString('base64') }
  if (data.includes(0)) return { kind: 'none', reason: 'Binary file' }
  return { kind: 'text', text: data.toString('utf8') }
}
export async function readEntry(bytes: Buffer | ByteSource, name: string, entry: string, password?: string): Promise<EntryRead> {
  if (ext(name) === 'dmg') {
    const d = listDiskImage(Buffer.isBuffer(bytes) ? bufferSource(bytes) : bytes), f = d.entries.find((x) => x.name === entry && !x.dir)
    if (!f) throw new Error('No such entry')
    if (f.size > ENTRY_MAX) return { kind: 'none', reason: 'Larger than 1 MB' }
    return classify(d.read(entry, ENTRY_MAX), entry)
  }
  const buf = bytes as Buffer
  const a = await open(buf, name)
  let data: Buffer | undefined
  if (a.enc) {
    const f = a.enc.find((x) => x.name === entry && !x.dir)
    if (!f) throw new Error('No such entry')
    if (f.size > ENTRY_MAX) return { kind: 'none', reason: 'Larger than 1 MB' }
    data = zipRead(buf, f, password, ENTRY_MAX)
  } else if (a.tar) {
    const t = tarEntries(a.tar).find((x) => x.name === entry && !x.dir)
    if (!t) throw new Error('No such entry')
    if (t.size > ENTRY_MAX) return { kind: 'none', reason: 'Larger than 1 MB' }
    data = a.tar.subarray(t.at, t.at + t.size)
  } else data = a.single!.length > ENTRY_MAX ? undefined : a.single
  if (!data) return { kind: 'none', reason: 'Larger than 1 MB' }
  return classify(data, entry)
}

const cell = (v: unknown): string | number | null =>
  v === null ? null : typeof v === 'number' ? v : typeof v === 'bigint' ? v.toString()
  : Buffer.isBuffer(v) ? `<blob ${v.length} bytes>` : String(v).length > 200 ? `${String(v).slice(0, 200)}…` : String(v)

export interface SqlitePage { tables: string[]; table: string; columns: string[]; rows: (string | number | null)[][]; total: number; page: number }
/** The database is opened from memory, read-only; the table name must be one the file itself lists (it is quoted into the query). */
export function sqlitePage(bytes: Buffer, table?: string, page = 0): SqlitePage {
  const db = new Database(bytes, { readonly: true })
  try {
    // Nothing the file defines may run: its views and triggers hold arbitrary SQL (a recursive view makes count(*) spin), so only plain tables are listed, and the schema is not trusted.
    db.pragma('trusted_schema = OFF'); db.pragma('query_only = ON')
    const tables = (db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").all() as { name: string }[]).map((r) => r.name)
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

export interface EpubBook { chapters: { href: string; title: string }[]; chapter: number; html: string; text: string }
const strip = (h: string) => h
  .replace(/<(script|style|iframe|object|embed|link|meta|base)\b[\s\S]*?(<\/\1>|$)/gi, '')
  .replace(/<(script|iframe|object|embed|link|meta|base)\b[^>]*>/gi, '')
  .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/\s(src|href|xlink:href)\s*=\s*("\s*(?!data:|#)[^"]*"|'\s*(?!data:|#)[^']*')/gi, '')
/** What a book may bring into a chapter: pictures, audio, video and caption tracks from inside the book itself, each capped; nothing is fetched from anywhere else. */
const MEDIA: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', vtt: 'text/vtt' }
const RES_EACH = 4 * 1024 * 1024, RES_TOTAL = 16 * 1024 * 1024
/** The most one XML or XHTML part of a book may inflate to. */
const EPUB_PART = 4 * 1024 * 1024
function inlineMedia(z: ZipFiles, html: string, chapterHref: string): string {
  const dir = path.posix.dirname(chapterHref)
  const found = new Map<string, string | undefined>()
  let total = 0
  for (const m of html.matchAll(/<(img|audio|video|source|track)\b[^>]*?\s(?:src)\s*=\s*"([^"]+)"/gi)) {
    const src = m[2]!
    if (found.has(src) || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(src)) continue
    const mt = MEDIA[ext(src.split(/[?#]/)[0]!)]
    let data: Buffer | undefined
    try { data = mt ? z.read(path.posix.normalize(path.posix.join(dir, decodeURIComponent(src.split(/[?#]/)[0]!))), Math.min(RES_EACH, RES_TOTAL - total)) : undefined } catch { /* too big, damaged, malformed escape: left out */ }
    if (!data || !mt) { found.set(src, undefined); continue }
    total += data.length
    found.set(src, `data:${mt};base64,${data.toString('base64')}`)
  }
  return html.replace(/(<(?:img|audio|video|source|track)\b[^>]*?\ssrc\s*=\s*")([^"]+)(")/gi, (all, a: string, src: string, c: string) => (found.get(src) ? a + found.get(src) + c : all))
}
const plain = (h: string) => h.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<\/(p|div|h[1-6]|li|tr|br)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&(lt|gt|quot|apos|amp|nbsp);/g, (_, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', nbsp: ' ' } as Record<string, string>)[e]!).replace(/\n{3,}/g, '\n\n').trim()
/** Spine order from the OPF with titles from the book's own table of contents; the chapter body is stripped of scripts, styles and every external reference before the client frames it. */
export async function epubChapter(bytes: Buffer, index = 0): Promise<EpubBook> {
  const z = zipReader(bytes)
  const rd = async (p: string) => { const f = z.read(p, EPUB_PART); if (!f) throw new Error('Not a readable EPUB'); return f.toString('utf8') }
  const opfPath = /full-path="([^"]+)"/.exec(await rd('META-INF/container.xml'))?.[1]
  if (!opfPath) throw new Error('Not a readable EPUB')
  const opf = await rd(opfPath), dir = opfPath.includes('/') ? opfPath.replace(/[^/]*$/, '') : ''
  const manifest = new Map<string, string>()
  let toc: string | undefined
  for (const m of opf.matchAll(/<item\b[^>]*>/g)) {
    const id = /\bid="([^"]+)"/.exec(m[0])?.[1], href = /\bhref="([^"]+)"/.exec(m[0])?.[1]
    if (id && href) manifest.set(id, decodeURIComponent(href))
    if (href && (/properties="[^"]*\bnav\b/.test(m[0]) || /application\/x-dtbncx\+xml/.test(m[0]))) toc = dir + decodeURIComponent(href)
  }
  const titles = new Map<string, string>()
  if (toc) {
    try {
      const t = await rd(toc), tdir = path.posix.dirname(toc)
      const add = (href: string, label: string) => { const k = path.posix.normalize(path.posix.join(tdir, decodeURIComponent(href.split('#')[0]!))); if (label.trim() && !titles.has(k)) titles.set(k, plain(label).replace(/\s+/g, ' ').trim()) }
      for (const m of t.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) add(m[1]!, m[2]!)
      for (const m of t.matchAll(/<navPoint\b[\s\S]*?<text>([^<]*)<\/text>[\s\S]*?<content\b[^>]*\bsrc="([^"]+)"/gi)) add(m[2]!, m[1]!)
    } catch { /* titles fall back to Chapter N */ }
  }
  const chapters = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map((m) => manifest.get(m[1]!)).filter((h): h is string => !!h).slice(0, 500)
    .map((href, i) => ({ href: dir + href, title: titles.get(path.posix.normalize(dir + href)) ?? `Chapter ${i + 1}` }))
  if (!chapters.length) throw new Error('This EPUB has no chapters')
  const n = Math.min(Math.max(0, Math.floor(index) || 0), chapters.length - 1)
  const raw = z.read(chapters[n]!.href, EPUB_PART)?.toString('utf8')
  if (raw === undefined) throw new Error('Chapter missing from the EPUB')
  const title = /<title>([^<]+)<\/title>/i.exec(raw)?.[1]?.trim()
  if (title && chapters[n]!.title.startsWith('Chapter ')) chapters[n]!.title = title
  const body = (/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(raw)?.[1] ?? raw).slice(0, 2 * 1024 * 1024)
  const html = strip(inlineMedia(z, body, chapters[n]!.href))
  return { chapters, chapter: n, html, text: plain(strip(body)).slice(0, 300_000) }
}
