import { log } from '../../log.js';
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { BotFile, BotFileVersion } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { byExt, CODE_EXT, extOf, textKindOf } from '../../uploads/detect.js'
import { inHeld, removeTree } from '../../regularfile.js'
import { assertUnder, baseName, BOT_DIR, cleanRel, copyFileSafe, dirName, filesDir, foldKey, held, indexFile, mkHeld, ownerDir, readFileSafe, resolveIn, rmHeld, sameBytes, SHARED_DIR, type OwnerRef } from './paths.js'
import { CtxWeakMap } from '../../rawctx.js'
import { blobPath } from '../../uploads/blobs.js'

/**
 * Bot and crew files as real folders. The folder is the truth for text; a small sidecar index (`files.index.json`, next to the
 * folder, not in it) maps the stable file id to its path and keeps what a folder cannot: taint source, author, kind, version.
 * `.history/<path>/<version>` holds the last KEEP_VERSIONS snapshots, `.trash/<id>/` what was deleted in the last TRASH_DAYS.
 * Upload blobs (PDF, DOCX, XLSX, images, zips) stay content-addressed; their rows are index-only entries with a path.
 */
export const MAX_TEXT = 1_048_576, KEEP_VERSIONS = 50, TRASH_DAYS = 30
/** How long the blob sweep waits for a history nobody has read yet and that cannot be opened (its folder is away or closed). */
export const WAIT_DAYS = 7
/** The biggest file read whole into memory (to store an original, or to read its text). A bigger one stays in its folder as a plain file. */
export const READ_MAX = 100 * 1_048_576
/** The source marker for a file nobody could attribute (written while a turn ran for too long). It counts as untrusted like any other source. */
export const UNKNOWN_SOURCE = 'unknown-source'
/** How long a file written by an untrusted turn stays tainted. */
export const TAINT_WINDOW_MS = 15 * 60_000
/** Files per Bot or crew: the index is held, listed and rewritten whole, which stays quick to about here (5,000 rows: 5 ms a write). An object so a test can lower it. */
export const caps = { files: 5000 }
const DAY = 86_400_000
/** A blob-backed file whose disk copy changed less than this ago may still be mid-write: it is picked up once quiet. */
const SETTLE_MS = 500
/** Editor and sync leftovers that are never files of the owner. */
const JUNK = /(~|\.sw[a-p]|\.(tmp|temp|part|crdownload)([._-]\w+)?)$/i
const sha1 = (b: Buffer | string) => crypto.createHash('sha1').update(b).digest('hex')

interface Entry {
  id: string; path: string; kind: BotFile['kind']; version: number; createdAt: number; updatedAt: number
  author?: 'bot' | 'owner'; source?: string; autoSaved?: boolean; delivered?: number
  mediaType?: string; blobId?: string; size?: number; pages?: number; sheets?: string[]
  /** Disk-backed only: hash, mtime and size of the content as we last wrote or saw it. A matching one is our own write. */
  h?: string; mt?: number
  /** Blob-backed only: the disk copy changed and is being re-extracted; the old blob keeps serving until the new one replaces it. */
  stale?: true
  /** The originals its versions hold. Kept here as `.history` may be away or closed when the blob sweep asks; undefined = not read from there yet. */
  held?: Held
}
/** Version → blob id, at most KEEP_VERSIONS. */
type Held = Record<string, string>
interface TrashRec { entry: Entry; deletedAt: number }
export interface TrashItem { tid: string; id: string; path: string; name: string; kind: BotFile['kind']; size: number; deletedAt: number; expiresAt: number }
export interface Change { type: 'created' | 'edited' | 'moved' | 'deleted'; id: string; path: string }
/** `done`: a path whose writer says it is finished, so it is taken even if it was written this very moment. */
export interface By { author?: 'bot' | 'owner'; source?: string; done?: string }
/** A disk file as it was just before its bytes were read. */
export type Seen = Pick<fs.Stats, 'mtimeMs' | 'size'>
export const sameState = (a: Seen, b: Seen): boolean => a.mtimeMs === b.mtimeMs && a.size === b.size

// ---- text cache: validated by mtime+size on every read ----
const cache = new Map<string, string>()
let cacheChars = 0
const CACHE_MAX = 48_000_000
const cached = (key: string, load: () => string): string => {
  const hit = cache.get(key)
  if (hit !== undefined) { cache.delete(key); cache.set(key, hit); return hit }
  const v = load()
  cache.set(key, v)
  cacheChars += v.length
  for (const [k, old] of cache) { if (cacheChars <= CACHE_MAX) break; cache.delete(k); cacheChars -= old.length }
  return v
}

/** Write via a temp file and rename. With `root` (the files folder) both happen in the one folder that was there when it began, never through a link. */
export const atomicWrite = (abs: string, data: Buffer | string, root?: string): void => {
  if (root) return held(abs, root, (p) => atomicWrite(p, data))
  const tmp = path.join(path.dirname(abs), `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
  try { fs.writeFileSync(tmp, data, { flag: 'wx' }); fs.renameSync(tmp, abs) } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
}
/** The most that is read of a JSON file the Bot's box can write. */
const JSON_MAX = 8_000_000
/** JSON from a file the Bot's box may have replaced: never followed through a link, never a fifo. */
const readJson = <T>(f: string, max = JSON_MAX, root?: string): T | undefined => { try { return JSON.parse(readFileSafe(f, max, root)!.toString('utf8')) as T } catch { return undefined } }
/** Rename in the files folder `root`, by the folders that are there now (see `held`). */
const moveHeld = (root: string, a: string, b: string): void => held(a, root, (x) => held(b, root, (y) => fs.renameSync(x, y)))
/** `atomicWrite` for a file already on disk, of any size (copied a chunk at a time). `from`: the folder `src` must be inside, when it is not the files folder `root`. */
const atomicCopy = (src: string, abs: string, root: string, from = root): void => {
  const tmp = path.join(path.dirname(abs), `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
  copyFileSafe(src, tmp, root, from)
  try { moveHeld(root, tmp, abs) } catch (e) { rmHeld(root, tmp); throw e }
}
const strip = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
/** The kind of a file that only the folder holds. `text`: its content, when it reads as text. */
const kindOnDisk = (rel: string, text: string | undefined): BotFile['kind'] => (text === undefined ? 'other' : textKindOf(baseName(rel)) ?? 'txt')
const textName = (rel: string): boolean => !!textKindOf(baseName(rel)) || CODE_EXT.has(extOf(rel))
const rmEmptyDirs = (root: string, from: string, top = root): void => {
  for (let d = from; d !== top && d.startsWith(top); d = path.dirname(d)) { try { held(d, root, (p) => fs.rmdirSync(p)) } catch { return } }
}

class Owner {
  entries = new Map<string, Entry>()
  fold = new Map<string, string>()
  timer?: NodeJS.Timeout
  settle?: NodeJS.Timeout // the one pending re-check of a file that was still being written
  watcher?: fs.FSWatcher
  since = 0
  /** Trash records live here (outside the folder), not in the trash folder the box can write: a forged one cannot launder a file's taint. */
  trashRecs = new Map<string, TrashRec>()
  /** The source of the last tainted turn, until `until`: a process it left running in the box may still be writing files. */
  tainted?: { source: string; until: number }
  /** Since when a history the blob sweep needs could not be opened. In the index, so a restart does not start the wait over. */
  closedSince?: number
  /** Files the last look at the folder found past `caps.files`: on disk, not listed. */
  leftOut = 0
  constructor(readonly ref: OwnerRef, readonly dir: string, readonly files: string, readonly index: string) {}
  add(e: Entry): void { this.entries.set(e.id, e); this.fold.set(foldKey(e.path), e.id) }
  drop(id: string): void { const e = this.entries.get(id); if (e) { this.entries.delete(id); if (this.fold.get(foldKey(e.path)) === id) this.fold.delete(foldKey(e.path)) } }
  save(): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o755 })
    atomicWrite(this.index, JSON.stringify({ v: 1, entries: [...this.entries.values()], trash: Object.fromEntries(this.trashRecs), closedSince: this.closedSince }))
  }
  hist(rel: string) { return this.hidden('.history', rel.split('/')) }
  get trashDir() { return this.hidden('.trash', []) }
  /**
   * `.history` and `.trash` sit inside the folder the box can write, so the box can plant a link there that points at the host
   * (a link is only a name; the host would follow it). Any link on the way is removed (the link itself, never its target).
   */
  private hidden(top: string, segs: string[]): string {
    let cur = this.files
    for (const [i, s] of [top, ...segs].entries()) {
      cur = path.join(cur, s)
      const st = fs.lstatSync(cur, { throwIfNoEntry: false })
      if (!st) break
      if (st.isSymbolicLink() || (i === 0 && !st.isDirectory())) { log.warn('files', `[files] removed "${path.relative(this.files, cur)}": a link or file where a folder belongs`); rmHeld(this.files, cur); break }
    }
    return path.join(this.files, top, ...segs)
  }
}

type Row = BotFileVersion & { [k: string]: unknown }
/** What a version of a blob-backed file (docx, xlsx, pptx...) keeps besides its text: which original it was. */
export interface VersionBlob { blobId: string; size?: number; mediaType?: string; pages?: number; sheets?: string[]; /** Set when it had no viewer whatever its name says (a web page called report.pdf); else the name tells the kind. */ kind?: 'other' }
const blobPart = (r: Record<string, unknown>): VersionBlob | undefined => typeof r.blobId === 'string' && r.blobId
  ? { blobId: r.blobId, ...(typeof r.size === 'number' ? { size: r.size } : {}), ...(typeof r.mediaType === 'string' ? { mediaType: r.mediaType } : {}), ...(typeof r.pages === 'number' ? { pages: r.pages } : {}), ...(Array.isArray(r.sheets) ? { sheets: r.sheets as string[] } : {}), ...(r.kind === 'other' ? { kind: 'other' as const } : {}) } : undefined
interface Listed { at: number; author: 'agent' | 'owner'; name: string; label?: string; x?: Record<string, unknown> }
/** The version list of a history folder, by version number. The box can write it: what does not have the form of a version is left out. */
const listed = (meta: unknown): Record<string, Listed> => Object.fromEntries(Object.entries((meta && typeof meta === 'object' ? meta : {}) as Record<string, Listed>).filter(([n, v]) => /^(0|[1-9]\d{0,8})$/.test(n) && !!v && typeof v === 'object'))
const versionsIn = (dir: string): Record<string, Listed> => listed(readJson(path.join(dir, 'meta.json')))
/** The newest KEEP_VERSIONS that hold an original, from version `from` on. (Number keys come in ascending order.) */
const newest = (h: Record<string, string | undefined>, from = 0): Held => Object.fromEntries(Object.entries(h).filter((x): x is [string, string] => !!x[1] && Number(x[0]) >= from).slice(-KEEP_VERSIONS))

export class FileStore {
  private owners = new Map<string, Owner>()
  private byId = new Map<string, Owner>()
  private loaded = false
  private root: string
  constructor(private ctx: Pick<Ctx, 'cfg' | 'hub' | 'agents'>) { this.root = ctx.cfg.dataRoot }

  // ---- owners ----
  private key = (r: OwnerRef) => `${r.shared ? 's' : 'b'}:${r.id}`
  private load(): void {
    if (this.loaded) return
    this.loaded = true
    for (const [dir, shared] of [[BOT_DIR, false], [SHARED_DIR, true]] as const) {
      let ids: string[] = []
      try { ids = fs.readdirSync(path.join(this.root, dir)) } catch { continue }
      for (const id of ids) {
        try { this.open({ id, shared }, false) } catch { /* not an owner folder */ }
      }
    }
  }
  private open(ref: OwnerRef, create: boolean): Owner | undefined {
    const k = this.key(ref)
    let o = this.owners.get(k)
    if (o) return o
    const idx = indexFile(this.root, ref)
    const raw = readJson<{ entries?: Entry[]; trash?: Record<string, TrashRec>; closedSince?: number }>(idx, Infinity, path.dirname(idx)) // ours, not the box's: a long one is never taken for a damaged one, the taint markers are in it
    if (!raw && !create && !fs.existsSync(filesDir(this.root, ref))) return undefined
    o = new Owner(ref, ownerDir(this.root, ref), filesDir(this.root, ref), idx)
    if (!raw && fs.existsSync(idx)) fs.renameSync(idx, `${idx}.bad-${Date.now()}`) // unreadable: start over, the folder is adopted again
    for (const e of raw?.entries ?? []) { o.add(e); this.byId.set(e.id, o) }
    for (const [tid, r] of Object.entries(raw?.trash ?? {})) o.trashRecs.set(tid, r)
    o.closedSince = raw?.closedSince
    this.owners.set(k, o)
    if (create) fs.mkdirSync(o.files, { recursive: true, mode: 0o755 })
    this.watching?.(o)
    return o
  }
  private owner(ref: OwnerRef): Owner { this.load(); return this.open(ref, true)! }
  /** The owner if it exists; reading never makes folders. */
  private peek(ref: OwnerRef): Owner | undefined { this.load(); return this.open(ref, false) }
  /** Create the owner's folder (the box mounts it) and start watching it. */
  ensure(ref: OwnerRef): string { return this.owner(ref).files }
  all(): Owner[] { this.load(); return [...this.owners.values()] }
  /** Absolute folder of an owner without creating it. */
  dirOf(ref: OwnerRef): string { return filesDir(this.root, ref) }

  // ---- reading ----
  private fastAbs(o: Owner, rel: string): string | undefined {
    try {
      const abs = path.join(o.files, ...rel.split('/'))
      const st = fs.lstatSync(abs)
      if (!st.isFile()) return undefined
      return fs.realpathSync(abs) === path.join(fs.realpathSync(o.files), ...rel.split('/')) ? abs : resolveIn(o.files, rel).abs
    } catch { return undefined }
  }
  private text(o: Owner, e: Entry): string {
    if (e.blobId) {
      const f = path.join(this.root, 'blobtext', `${e.blobId}.txt`)
      try { const st = fs.statSync(f); return cached(`${f}|${st.mtimeMs}|${st.size}`, () => fs.readFileSync(f, 'utf8')) } catch { return '' } // the blob text cache is ours, not the box's
    }
    if (e.kind === 'other') return ''
    const abs = this.fastAbs(o, e.path)
    if (!abs) return ''
    try {
      const st = fs.lstatSync(abs)
      return st.isFile() && st.size <= MAX_TEXT ? cached(`${abs}|${st.mtimeMs}|${st.size}`, () => readFileSafe(abs, MAX_TEXT, o.files)?.toString('utf8') ?? '') : ''
    } catch { return '' }
  }
  private row(o: Owner, e: Entry, withText = true): BotFile {
    const { h: _h, mt: _mt, stale: _s, held: _o, ...m } = e
    return strip({ ...m, agentId: o.ref.id, name: baseName(e.path), ...(o.ref.shared ? { ownerKind: 'crew' as const } : {}), text: withText ? this.text(o, e) : '' }) as BotFile
  }
  get(id: string): BotFile | undefined { this.load(); const o = this.byId.get(id); const e = o?.entries.get(id); return o && e ? this.row(o, e) : undefined }
  /** Rows of a Bot and/or the crew folder with that id (no id: everything). */
  list(ownerId?: string, withText = true): BotFile[] {
    this.load()
    return this.all().filter((o) => !ownerId || o.ref.id === ownerId).flatMap((o) => [...o.entries.values()].map((e) => this.row(o, e, withText)))
  }
  /** Like list but without the text: cheap, for sizes, lists and blob references. */
  meta(ownerId?: string): BotFile[] { return this.list(ownerId, false) }
  byPath(ref: OwnerRef, rel: string): BotFile | undefined {
    const o = this.peek(ref)
    const id = o?.fold.get(foldKey(cleanRel(rel)))
    const e = id ? o!.entries.get(id) : undefined
    return e ? this.row(o!, e) : undefined
  }
  /** How many files the folder holds beyond the ones listed, for whoever shows the list. */
  leftOut(ref: OwnerRef): number { return this.peek(ref)?.leftOut ?? 0 }
  count(ref: OwnerRef): number { return this.peek(ref)?.entries.size ?? 0 }
  /** That name is not free: a file has it, or the folder holds something there that the index may not know yet. */
  taken(ref: OwnerRef, rel: string): boolean { const o = this.peek(ref); return !!o && this.inUse(o, cleanRel(rel)) }
  private inUse(o: Owner, rel: string): boolean { return o.fold.has(foldKey(rel)) || fs.existsSync(path.join(o.files, ...rel.split('/'))) || !!this.holds(o, rel) }
  /** What the folder holds under that name, however it is spelled there. Undefined for a link, or for a path through a file: neither is ever read as one of ours. */
  private holds(o: Owner, rel: string): { abs: string; rel: string; st: fs.Stats } | undefined {
    try { const r = resolveIn(o.files, rel), st = fs.lstatSync(r.abs, { throwIfNoEntry: false }); return st && { ...r, st } } catch { return undefined }
  }
  /** The absolute path of a disk-backed file (for Reveal in Finder), or the folder for index-only ones. */
  locate(id: string): { dir: string; file?: string } | undefined {
    this.load()
    const o = this.byId.get(id), e = o?.entries.get(id)
    if (!o || !e) return undefined
    const abs = e.blobId ? undefined : this.fastAbs(o, e.path)
    return { dir: abs ? path.dirname(abs) : o.files, ...(abs ? { file: abs } : {}) }
  }
  /** A blob-backed file whose disk copy changed and whose new blob is not stored yet. */
  stale(id: string): boolean { this.load(); return !!this.byId.get(id)?.entries.get(id)?.stale }
  /** The disk copy of a blob-backed file when it no longer matches the index (rewritten outside, not yet re-adopted); undefined otherwise, and for an empty one: what a failed command leaves behind never stands in for the stored original. */
  freshBytes(id: string): Buffer | undefined {
    this.load()
    const o = this.byId.get(id), c = o && this.changed(o, o.entries.get(id))
    return c?.st.size ? readFileSafe(c.abs, READ_MAX) : undefined
  }
  /** Where that newer copy is, whatever its size: to stream it rather than hold it. */
  freshFile(id: string): string | undefined {
    this.load()
    const o = this.byId.get(id), c = o && this.changed(o, o.entries.get(id))
    return c?.st.size ? c.abs : undefined
  }
  /** The folder holds other content (of any size) than the stored original: `copy` takes that, a row on the same blob would not. */
  newer(id: string): boolean {
    this.load()
    const o = this.byId.get(id), e = o?.entries.get(id), c = o && this.changed(o, e)
    return !!c?.st.size && !this.copyIs(o!, e!.path, e!.blobId!)
  }
  private changed(o: Owner, e?: Entry): { abs: string; st: fs.Stats } | undefined {
    const abs = e?.blobId ? this.fastAbs(o, e.path) : undefined, st = abs ? fs.lstatSync(abs, { throwIfNoEntry: false }) : undefined
    return abs && st && (e!.stale || !sameState(st, { mtimeMs: e!.mt ?? -1, size: e!.size ?? -1 })) ? { abs, st } : undefined
  }
  /** Folders that exist on disk (including empty ones), relative, sorted. */
  folders(ref: OwnerRef): string[] {
    const o = this.peek(ref)
    if (!o) return []
    const out: string[] = []
    const walk = (dir: string, rel: string, depth: number) => {
      if (depth > 8) return
      let ds: fs.Dirent[] = []
      try { ds = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const d of ds) {
        if (d.name.startsWith('.') || !d.isDirectory()) continue
        const r = rel ? `${rel}/${d.name}` : d.name
        out.push(r)
        walk(path.join(dir, d.name), r, depth + 1)
      }
    }
    walk(o.files, '', 1)
    return out.sort()
  }

  // ---- writing ----
  /** `seen`: the new blob holds what the file's own copy in the folder held at that moment (a delivery in place, a refresh). That copy is then never written to; if it changed since, the row stays stale and is read again. */
  put(f: BotFile, seen?: Seen): BotFile {
    this.load()
    const o = this.owner({ id: f.agentId, shared: !!f.ownerKind })
    const from = this.byId.get(f.id)
    let prev = from?.entries.get(f.id)
    const moved = !!prev && from !== o
    if (prev && moved) { prev = this.relocate(from!, o, prev); if (prev.source && !f.source) f = { ...f, source: prev.source } }
    const oldRel = prev?.path
    const hint = moved ? undefined : f.path, name = moved ? baseName(oldRel!) : f.name // a file changing owner keeps the path it was relocated to
    let want = hint ?? name
    if (oldRel && (!hint || foldKey(hint) === foldKey(oldRel))) want = name !== baseName(oldRel) ? [dirName(oldRel), name].filter(Boolean).join('/') : oldRel
    want = cleanRel(want, false) // rows from older code may hold long names: shorten, don't refuse
    const clash = o.fold.get(foldKey(want))
    if (clash && clash !== f.id) throw new Error(`"${want}" already exists`)
    const disk = !f.blobId && f.kind !== 'other'
    let rel = want
    let e: Entry
    let held = prev ? prev.held : {} // a new file has no versions yet
    if (disk) {
      const body = Buffer.from(f.text)
      const r = resolveIn(o.files, want, true)
      // The final name keeps the spelling it is given when this very file is renamed (a case-only rename).
      rel = oldRel && foldKey(oldRel) === foldKey(want) ? [dirName(r.rel), baseName(want)].filter(Boolean).join('/') : r.rel
      if (fs.lstatSync(r.abs, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`"${want}" is a folder`)
      if (oldRel && oldRel !== rel) this.moveOnDisk(o, oldRel, rel)
      const abs = path.join(path.dirname(r.abs), baseName(rel))
      const had = fs.lstatSync(abs, { throwIfNoEntry: false })
      // The caller handed back the text the store reads (a move, a rename, a transfer): never re-encode it. A file over MAX_TEXT reads as '' and a non-UTF-8 one reads lossy, so rewriting would empty or corrupt it. ('' over a big:/err: file is the unread text, not a request to empty it.)
      if (had?.isFile() && prev?.h && f.text === this.text(o, { ...prev, path: rel })) {
        e = { ...this.base(f, rel), size: had.size, h: prev.h, mt: prev.mt }
      } else {
      const h = sha1(body)
      if (prev && had?.isFile() && had.size > MAX_TEXT) this.setAside(o, { ...prev, path: rel }, f.source) // no version holds text this long
      if (!(prev?.h === h && had && had.mtimeMs === prev.mt && had.size === body.length)) atomicWrite(abs, body, o.files) // unchanged since we wrote it: no rewrite
      e = { ...this.base(f, rel), size: body.length, h, mt: fs.statSync(abs).mtimeMs }
      }
    } else {
      if (f.blobId) {
        const dir = path.join(this.root, 'blobtext'), t = path.join(dir, `${f.blobId}.txt`)
        if (f.text && !fs.existsSync(t)) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); atomicWrite(t, f.text) }
      }
      if (oldRel && oldRel !== want) { // its copy in the folder, if it has one, and its versions move along
        if (this.fastAbs(o, oldRel)) rel = [dirName(resolveIn(o.files, want).rel), baseName(want)].filter(Boolean).join('/')
        this.moveOnDisk(o, oldRel, rel)
      }
      e = { ...this.base(f, rel), ...(f.size !== undefined ? { size: f.size } : prev?.size !== undefined ? { size: prev.size } : {}), ...(prev?.h ? { h: prev.h, mt: prev.mt } : {}) }
      if (f.blobId && prev) {
        const old = { ...prev, path: rel }, text = !prev.blobId && prev.kind !== 'other'
        if (text || !prev.blobId && !seen && !this.copyIs(o, rel, f.blobId)) { this.setAside(o, old, f.source, { versions: text, copy: !!seen }); if (text) held = undefined; delete e.h; delete e.mt }
        else if (prev.blobId && !seen) {
          // A new version brings content (an upload, a restore), even when it is the original this row already had. The same version is only a move or a mark: newer content in the folder is still to be read.
          if (f.version !== prev.version || f.blobId !== prev.blobId) this.syncCopy(o, e, f.blobId, old)
          else if (prev.stale) e.stale = true
        }
      }
      if (f.blobId && seen) this.keepCopy(o, e, seen)
      else if (f.blobId && !prev) this.claimName(o, e, f.blobId, f.source)
    }
    if (prev) o.drop(f.id)
    o.add(strip({ ...e, held }))
    this.byId.set(f.id, o)
    o.save()
    return this.row(o, o.entries.get(f.id)!)
  }
  /** A new blob-backed file whose name the folder already holds a file under that the index does not know yet (a shell wrote it this turn): left there, it would pass for newer content of this one. */
  private claimName(o: Owner, e: Entry, blobId: string, by?: string): void {
    const at = this.holds(o, e.path)
    if (!at?.st.isFile()) return
    const { h, text } = this.hash(at.abs, at.st, o.files), now = Date.now()
    if (this.copyIs(o, at.rel, blobId)) Object.assign(e, { path: at.rel, size: at.st.size, mt: at.st.mtimeMs, h })
    else this.setAside(o, { id: '', path: at.rel, kind: kindOnDisk(at.rel, text), version: 1, createdAt: now, updatedAt: now, author: 'bot' }, by)
  }
  /** A blob-backed file that also sits on disk (adopted from a folder): a new blob (an Office save, a restore) must replace that copy too, or /blob would serve the old disk bytes as "fresh". */
  private syncCopy(o: Owner, e: Entry, blobId: string, prev: Entry): void {
    const abs = this.fastAbs(o, e.path)
    const blob = abs ? blobPath(this.root, blobId) : undefined
    if (!abs || !blob || !fs.existsSync(blob)) return
    let st = fs.lstatSync(abs)
    if (!this.copyIs(o, e.path, blobId)) {
      if (this.changed(o, prev) && !this.copyIs(o, e.path, prev.blobId!)) { // saved since it was stored: no blob holds it
        const { blobId: _b, pages: _p, sheets: _s, stale: _t, ...rest } = prev
        this.setAside(o, { ...rest, kind: kindOnDisk(e.path, this.hash(abs, st, o.files).text) }, e.source)
      }
      atomicCopy(blob, abs, o.files, path.dirname(blob))
      st = fs.statSync(abs)
    }
    e.mt = st.mtimeMs; e.size = st.size; e.h = this.hash(abs, st, o.files).h
  }
  private copyIs(o: Owner, rel: string, blobId: string): boolean {
    const abs = this.fastAbs(o, rel), blob = abs && blobPath(this.root, blobId)
    return !!blob && sameBytes(abs, blob, o.files)
  }
  /** The blob was read from the disk copy: record which state of it, and that it has moved on when it has. */
  private keepCopy(o: Owner, e: Entry, seen: Seen): void {
    const abs = this.fastAbs(o, e.path), st = abs ? fs.lstatSync(abs, { throwIfNoEntry: false }) : undefined
    if (!st) return
    e.mt = seen.mtimeMs; e.size = seen.size
    if (!sameState(st, seen)) e.stale = true
  }
  /**
   * Something else is about to take the place of a file whose only copy is the one on disk (no blob, no version): that copy goes to the Trash as an item of its own.
   * `by`: the source of what replaces it. `versions`: they belong to that file and go along. `copy`: the file itself stays where it is.
   */
  private setAside(o: Owner, e: Entry, by?: string, how: { versions?: boolean; copy?: boolean } = {}): void {
    const abs = this.fastAbs(o, e.path), hist = o.hist(e.path)
    const last = abs || !how.versions ? undefined : readFileSafe(path.join(hist, String(e.version)), MAX_TEXT) // the file is gone: its last version is what is left of it
    if (!abs && !last) return
    const id = crypto.randomUUID(), t = path.join(o.trashDir, id), st = abs ? fs.lstatSync(abs) : undefined
    o.trashRecs.set(id, { entry: { ...e, id, held: how.versions ? e.held : {}, ...(abs && st ? { source: this.sourceNow(o, e, abs, by), size: st.size, mt: st.mtimeMs, h: this.hash(abs, st, o.files).h } : {}) }, deletedAt: Date.now() })
    o.save()
    mkHeld(o.files, t)
    const data = path.join(t, 'data')
    if (!abs) atomicWrite(data, last!, o.files)
    else if (how.copy) copyFileSafe(abs, data, o.files)
    else moveHeld(o.files, abs, data)
    if (how.versions && fs.existsSync(hist)) moveHeld(o.files, hist, path.join(t, 'history'))
  }
  /** The source of the file as it is on disk now. Content that changed since it was last read has not been put down to anyone yet, so it never counts as clean: `by` (what is known to be writing here), else unknown. */
  private sourceNow(o: Owner, e: Entry, abs: string, by?: string): string | undefined {
    if (e.source) return e.source
    const st = fs.lstatSync(abs)
    const read = st.mtimeMs === e.mt && st.size === e.size || this.hash(abs, st, o.files).h === e.h || !!e.blobId && this.copyIs(o, e.path, e.blobId)
    return read ? undefined : by ?? UNKNOWN_SOURCE
  }
  private base(f: BotFile, rel: string): Entry {
    return {
      id: f.id, path: rel, kind: f.kind, version: f.version, createdAt: f.createdAt, updatedAt: f.updatedAt,
      author: f.author, source: f.source, autoSaved: f.autoSaved, delivered: f.delivered,
      mediaType: f.mediaType, blobId: f.blobId, pages: f.pages, sheets: f.sheets,
    }
  }
  private moveOnDisk(o: Owner, from: string, to: string): void {
    const a = this.fastAbs(o, from), there = this.holds(o, to)
    // A file the index does not know yet, also when this one has no copy to move: it would pass for its newer content. (The same one, or the same name: only the case changes.)
    if (there && (a ? there.st.ino !== fs.lstatSync(a).ino : foldKey(from) !== foldKey(to))) throw new Error(`"${to}" already exists`)
    if (a) {
      const r = resolveIn(o.files, to, true)
      const dest = path.join(path.dirname(r.abs), baseName(to))
      if (a !== dest) moveHeld(o.files, a, dest)
      rmEmptyDirs(o.files, path.dirname(a))
    }
    this.moveHist(o, from, to)
  }
  private moveHist(o: Owner, from: string, to: string): void {
    const h = o.hist(from)
    if (!fs.existsSync(h) || from === to) return
    const dest = o.hist(to), there = fs.lstatSync(dest, { throwIfNoEntry: false })
    mkHeld(o.files, path.dirname(dest))
    if (there && there.ino !== fs.lstatSync(h).ino) rmHeld(o.files, dest) // left by an earlier file of that name (it is the same folder when only the case changes and the disk ignores case)
    moveHeld(o.files, h, dest)
    rmEmptyDirs(o.files, path.dirname(h), path.join(o.files, '.history'))
  }
  /** A file changing owner (a section's files moving to a Bot): content and history go along, the old copy goes. Returns the new entry. */
  private relocate(from: Owner, to: Owner, e: Entry): Entry {
    const src = this.fastAbs(from, e.path), was = src ? fs.lstatSync(src) : undefined
    let rel = e.path
    while (this.inUse(to, rel)) rel = rel.replace(/(\.[^./]+)?$/, ' (moved)$1')
    const source = src ? this.sourceNow(from, e, src) : e.source
    if (src) {
      const dest = resolveIn(to.files, rel, true).abs
      assertUnder(to.files, path.dirname(dest))
      atomicCopy(src, dest, to.files, from.files)
      rmHeld(from.files, src)
      rmEmptyDirs(from.files, path.dirname(src))
    }
    const h = from.hist(e.path)
    if (fs.existsSync(h)) {
      const dest = to.hist(rel)
      mkHeld(to.files, dest)
      for (const n of fs.readdirSync(h)) { const b = readFileSafe(path.join(h, n), 8_000_000, from.files); if (b) atomicWrite(path.join(dest, n), b, to.files) } // versions and meta.json: a link or a folder is not ours
      rmHeld(from.files, h)
    }
    from.drop(e.id)
    from.save()
    const next: Entry = strip({ ...e, path: rel, source })
    if (was && !e.stale && was.mtimeMs === e.mt && was.size === e.size) next.mt = fs.statSync(resolveIn(to.files, rel).abs).mtimeMs // else it is still to be read: the next look at the folder sees it as changed
    to.add(next)
    this.byId.set(e.id, to)
    return next
  }

  /** Move or rename within the owner. Folders are made as needed. */
  move(id: string, to: string): BotFile {
    const f = this.get(id)
    if (!f) throw new Error('No such file')
    return this.put({ ...f, path: cleanRel(to), name: baseName(cleanRel(to)) })
  }
  /** A second file with the same bytes, made from the one on disk: for a file whose row has no text to make it from, or whose stored original is older. */
  copy(id: string, to: string): BotFile {
    this.load()
    const o = this.byId.get(id), e = o?.entries.get(id), abs = o && e ? this.fastAbs(o, e.path) : undefined
    if (!o || !e || !abs) throw new Error('That file could not be read')
    if (o.entries.size >= caps.files) throw new Error(`At most ${caps.files} files per ${o.ref.shared ? 'crew' : 'Bot'}`)
    const r = resolveIn(o.files, to, true)
    if (o.fold.has(foldKey(r.rel)) || fs.lstatSync(r.abs, { throwIfNoEntry: false })) throw new Error(`"${to}" already exists`)
    assertUnder(o.files, path.dirname(r.abs))
    const tmp = path.join(path.dirname(r.abs), `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
    copyFileSafe(abs, tmp, o.files)
    moveHeld(o.files, tmp, r.abs)
    const st = fs.lstatSync(r.abs), now = Date.now(), { h, text } = this.hash(r.abs, st, o.files), { blobId, pages: _p, sheets: _s, stale: _t, held: _o, ...rest } = e
    const next: Entry = strip({
      ...rest, ...(blobId ? { kind: kindOnDisk(r.rel, text) } : {}), id: crypto.randomUUID(), path: r.rel, version: 1, createdAt: now, updatedAt: now,
      author: 'owner' as const, source: this.sourceNow(o, e, abs), delivered: undefined, autoSaved: undefined, size: st.size, mt: st.mtimeMs, h, held: {},
    })
    o.add(next); this.byId.set(next.id, o)
    if (blobId && text !== undefined) this.snap(o, next, { version: 1, text, name: baseName(r.rel), author: 'owner', createdAt: now })
    o.save()
    if (next.kind === 'other') this.adopted?.(o.ref, [{ type: 'created', id: next.id, path: next.path }]) // a PDF or Office file gets its viewer
    return this.row(o, next)
  }
  /** Remove a folder's empty folders, deepest first, once its files are gone (Trash). Never follows a link; a folder that still holds anything stays. */
  pruneFolder(ref: OwnerRef, rel: string): void {
    const o = this.peek(ref)
    if (!o) return
    const top = resolveIn(o.files, `${cleanRel(rel)}/x`, false).abs
    const walk = (p: string, depth: number) => {
      try {
        if (depth < 9) inHeld(p, (at) => { for (const d of fs.readdirSync(at, { withFileTypes: true })) if (d.isDirectory()) walk(path.join(at, d.name), depth + 1) })
        fs.rmdirSync(p)
      } catch { /* not empty, or not a folder any more */ }
    }
    const dir = path.dirname(top)
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return // its last file already took it along
    assertUnder(o.files, dir)
    held(dir, o.files, (p) => walk(p, 0))
    rmEmptyDirs(o.files, path.dirname(dir))
  }
  makeFolder(ref: OwnerRef, rel: string): string {
    const o = this.owner(ref)
    const r = resolveIn(o.files, `${cleanRel(rel)}/x`, true) // creates the parents
    return dirName(r.rel)
  }

  // ---- history ----
  private snap(o: Owner, e: Entry, v: { version: number; text: string; name: string; author: 'agent' | 'owner'; createdAt: number; label?: string; x?: VersionBlob }): void {
    const dir = o.hist(e.path)
    mkHeld(o.files, dir)
    atomicWrite(path.join(dir, String(v.version)), v.text, o.files)
    const meta = versionsIn(dir)
    meta[v.version] = { at: v.createdAt, author: v.author, name: v.name, ...(v.label ? { label: v.label } : {}), ...(v.x ? { x: { ...v.x } } : {}) }
    const all = Object.keys(meta).map(Number), old = all.slice(0, -KEEP_VERSIONS)
    for (const n of old) { delete meta[n]; rmHeld(o.files, path.join(dir, String(n))) }
    if (e.held) { // else nobody has read the list yet: the next sweep takes it whole
      // Only a pruned version lets go of its original, not one the list does not show: the folder with the earlier versions may be away.
      const was = e.held
      e.held = newest({ ...was, [v.version]: v.x?.blobId }, old.length ? all[old.length] : 0)
      if (JSON.stringify(e.held) !== JSON.stringify(was)) o.save() // before the history has a new one: stopped in between, the index still knows it
    }
    atomicWrite(path.join(dir, 'meta.json'), JSON.stringify(meta), o.files)
  }
  private histRows(o: Owner, e: Entry, withText: boolean): Row[] {
    const dir = o.hist(e.path)
    const meta = versionsIn(dir)
    return Object.keys(meta).map(Number).map((n) => {
      let text = ''
      if (withText) text = readFileSafe(path.join(dir, String(n)), MAX_TEXT)?.toString('utf8') ?? '' // pruned, or not a plain file
      return { id: `${e.id}:${n}`, agentId: e.id, fileId: e.id, version: n, text, name: meta[n]!.name, createdAt: meta[n]!.at, author: meta[n]!.author, ...(meta[n]!.label ? { label: meta[n]!.label } : {}), ...blobPart(meta[n]!.x ?? {}) } as Row
    })
  }
  /** The version rows of one file, as the stores of the versioned module see them. `list` leaves the text out; `get` has it. */
  get versions() {
    const split = (rid: string): [Owner, Entry, number] | undefined => {
      this.load()
      const i = rid.lastIndexOf(':')
      const o = this.byId.get(rid.slice(0, i)), e = o?.entries.get(rid.slice(0, i))
      return o && e ? [o, e, Number(rid.slice(i + 1))] : undefined
    }
    return {
      get: (rid: string): BotFileVersion | undefined => { const s = split(rid); return s ? this.histRows(s[0], s[1], true).find((r) => r.version === s[2]) : undefined },
      list: (fileId?: string): BotFileVersion[] => {
        this.load()
        if (!fileId) return this.all().flatMap((o) => [...o.entries.values()].flatMap((e) => this.histRows(o, e, false)))
        const o = this.byId.get(fileId), e = o?.entries.get(fileId)
        return o && e ? this.histRows(o, e, false) : []
      },
      put: (r: BotFileVersion & Record<string, unknown>): BotFileVersion => { this.load(); const o = this.byId.get(r.fileId), e = o?.entries.get(r.fileId); if (o && e && (r.text || !unread(this.row(o, e)))) this.snap(o, e, { version: r.version, text: r.text, name: r.name, author: r.author, createdAt: r.createdAt, label: r.label, x: blobPart(r.version === e.version ? { ...r, kind: e.kind } : r) }); return r },
      del: (rid: string): boolean => {
        const s = split(rid)
        if (!s) return false
        const [o, e, n] = s, dir = o.hist(e.path), meta = versionsIn(dir)
        if (!(n in meta)) return false
        delete meta[n]
        rmHeld(o.files, path.join(dir, String(n)))
        atomicWrite(path.join(dir, 'meta.json'), JSON.stringify(meta), o.files)
        if (e.held?.[n]) { e.held = newest({ ...e.held, [n]: undefined }); o.save() }
        return true
      },
      delByAgent: (fileId: string): void => { const s = split(`${fileId}:0`); if (s) { rmHeld(s[0].files, s[0].hist(s[1].path)); s[1].held = {} } },
    }
  }

  // ---- delete, trash, restore ----
  /** Delete to the trash (restorable for TRASH_DAYS). `by`: the source of what replaces it, if anything does. */
  del(id: string, by?: string): boolean { return this.remove(id, true, by) }
  /** Delete for good, history and trash copy included (revoked sources, a deleted Bot). */
  purge(id: string): boolean { return this.remove(id, false) }
  delByAgent(ownerId: string): void { for (const f of this.meta(ownerId)) this.purge(f.id) }
  private remove(id: string, toTrash: boolean, by?: string): boolean {
    this.load()
    const o = this.byId.get(id), e = o?.entries.get(id)
    if (!o || !e) return false
    const abs = this.fastAbs(o, e.path) // a blobId entry (adopted PDF) still has its file on disk: leaving it re-adopts it
    if (toTrash) {
      const t = path.join(o.trashDir, id)
      o.trashRecs.set(id, { entry: abs ? strip({ ...e, source: this.sourceNow(o, e, abs, by) }) : e, deletedAt: Date.now() })
      o.save() // the record first: a crash after this leaves the file in place and a record without a folder, which is ignored
      rmHeld(o.files, t)
      mkHeld(o.files, t)
      if (abs) moveHeld(o.files, abs, path.join(t, 'data'))
      const h = o.hist(e.path)
      if (fs.existsSync(h)) moveHeld(o.files, h, path.join(t, 'history'))
    } else {
      o.trashRecs.delete(id)
      if (abs) rmHeld(o.files, abs)
      rmHeld(o.files, o.hist(e.path))
      rmHeld(o.files, path.join(o.trashDir, id))
    }
    if (abs) rmEmptyDirs(o.files, path.dirname(abs))
    rmEmptyDirs(o.files, path.dirname(o.hist(e.path)), path.join(o.files, '.history'))
    o.drop(id)
    this.byId.delete(id)
    o.save()
    return true
  }
  /** Delete a whole Bot's or crew's folder for good. */
  purgeOwner(ref: OwnerRef): void {
    this.load()
    const o = this.owners.get(this.key(ref))
    if (o) {
      o.watcher?.close(); clearTimeout(o.timer); clearTimeout(o.settle)
      for (const id of o.entries.keys()) this.byId.delete(id)
      this.owners.delete(this.key(ref))
    }
    const dir = ownerDir(this.root, ref)
    if (fs.existsSync(dir)) removeTree(path.join(fs.realpathSync.native(path.dirname(dir)), ref.id))
  }
  /**
   * What is in the Trash. The record of each item is in the index (outside the folder); a trash folder the index does not know
   * (the box can write `.trash`, and older versions kept the record inside it) is listed too, but as a new file of unknown source.
   */
  private trashRec(o: Owner, tid: string): TrashRec | undefined {
    if (!/^[\w-]+$/.test(tid) || !fs.existsSync(path.join(o.trashDir, tid))) return undefined
    const known = o.trashRecs.get(tid)
    if (known) return known
    const r = readJson<TrashRec>(path.join(o.trashDir, tid, 'entry.json'))
    if (!r?.entry || typeof r.entry.path !== 'string' || typeof r.entry.version !== 'number') return undefined
    // Nothing in it is trusted: a fresh id, no blob, and a source so that reading it taints.
    const { blobId: _b, mediaType: _m, h: _h, mt: _t, held: _o, ...rest } = r.entry
    return { entry: { ...rest, id: crypto.randomUUID(), kind: textKindOf(baseName(rest.path)) ?? 'txt', source: 'unknown-source', author: undefined }, deletedAt: Number(r.deletedAt) || Date.now() }
  }
  trash(ref: OwnerRef): TrashItem[] {
    const o = this.peek(ref)
    if (!o) return []
    let ids: string[] = []
    try { ids = fs.readdirSync(o.trashDir) } catch { return [] }
    return ids.flatMap((tid) => {
      const r = this.trashRec(o, tid)
      return r ? [{ tid, id: r.entry.id, path: r.entry.path, name: baseName(r.entry.path), kind: r.entry.kind, size: r.entry.size ?? 0, deletedAt: r.deletedAt, expiresAt: r.deletedAt + TRASH_DAYS * DAY }] : []
    }).sort((a, b) => b.deletedAt - a.deletedAt)
  }
  /** Put a trashed file back under its old path (a "(restored)" suffix if the name is taken). Same id, same version. */
  restore(ref: OwnerRef, tid: string): BotFile {
    const o = this.peek(ref)
    const r = o && this.trashRec(o, tid)
    if (!o || !r) throw new Error('No such item in the trash')
    const t = path.join(o.trashDir, tid)
    if (o.entries.has(r.entry.id)) throw new Error('That file is already back')
    let rel = cleanRel(r.entry.path)
    for (let i = 1; this.inUse(o, rel); i++) rel = r.entry.path.replace(/(\.[^./]+)?$/, ` (restored${i > 1 ? ` ${i}` : ''})$1`)
    const e: Entry = { ...r.entry, path: rel }
    const data = path.join(t, 'data')
    if (fs.lstatSync(data, { throwIfNoEntry: false })?.isFile()) {
      const dest = resolveIn(o.files, rel, true).abs
      moveHeld(o.files, data, dest)
      const st = fs.statSync(dest)
      if (!e.blobId) { e.mt = st.mtimeMs; e.size = st.size } // a stored file keeps what was recorded: a copy saved again just before it went to the Trash still shows as newer
    }
    const hist = path.join(t, 'history')
    if (fs.lstatSync(hist, { throwIfNoEntry: false })?.isDirectory()) { mkHeld(o.files, path.dirname(o.hist(rel))); moveHeld(o.files, hist, o.hist(rel)) }
    rmHeld(o.files, t)
    o.trashRecs.delete(tid)
    o.add(e)
    this.byId.set(e.id, o)
    o.save()
    if (e.kind === 'other' && !e.blobId) this.adopted?.(o.ref, [{ type: 'created', id: e.id, path: e.path }]) // a PDF or Office file kept as it was gets its viewer back
    this.ctx.hub.publish('canvas', { type: 'updated', id: e.id, version: e.version })
    return this.row(o, e)
  }
  purgeTrash(ref: OwnerRef, tid: string): boolean {
    const o = this.peek(ref)
    if (!o || !/^[\w-]+$/.test(tid)) return false
    const t = path.join(o.trashDir, tid)
    const had = fs.existsSync(t) || o.trashRecs.has(tid)
    rmHeld(o.files, t)
    if (o.trashRecs.delete(tid)) o.save()
    return had
  }
  /** Drop trash older than TRASH_DAYS in every owner; returns how many items went. A record whose folder is gone is not listed, but it still holds on to its originals: it goes at the same age. */
  sweepTrash(now = Date.now()): number {
    let n = 0
    for (const o of this.all()) {
      try {
        for (const i of this.trash(o.ref)) if (now >= i.expiresAt) { this.purgeTrash(o.ref, i.tid); n++ }
        if (!fs.existsSync(o.files)) continue // away, not empty
        const old = [...o.trashRecs].filter(([tid, r]) => now >= r.deletedAt + TRASH_DAYS * DAY && !fs.existsSync(path.join(o.trashDir, tid)))
        for (const [tid] of old) o.trashRecs.delete(tid)
        if (old.length) o.save()
      } catch (e) { log.warn('files', `[files] ${o.ref.id}: trash not swept`, { extra: (e as Error).message }) } // its folder is being changed: the next sweep, and the other Bots' now
    }
    return n
  }
  /**
   * Blob ids that older versions of files hold, live and trashed (the blob sweep must keep them: they are what Restore brings back).
   * Also those of rows without a blob: a stored file can be replaced by one too big to store, and a long table by a short one that is plain text.
   * Undefined while a history that was never read cannot be opened: then nobody can tell what is still needed. That wait ends after WAIT_DAYS,
   * or a folder that is gone for good would keep every file ever deleted on this server.
   */
  versionBlobs(now = Date.now()): string[] | undefined {
    const out: string[] = [], closed: string[] = []
    for (const o of this.all()) {
      let learned = false, shut = false
      const add = (e: Entry, dir: () => string): void => {
        if (!e.held) { e.held = this.past(o, dir)?.held; if (e.held) learned = true; else shut = true }
        out.push(...Object.values(e.held ?? {}))
      }
      for (const e of o.entries.values()) add(e, () => o.hist(e.path))
      for (const [tid, r] of o.trashRecs) add(r.entry, () => path.join(o.trashDir, tid, 'history'))
      const since = !shut ? undefined : o.closedSince !== undefined && o.closedSince <= now ? o.closedSince : now
      if (since !== o.closedSince) { o.closedSince = since; learned = true }
      if (learned && fs.existsSync(o.index)) try { o.save() } catch { /* read again after the next start */ } // (no index: the whole folder is away, and saving would make another in its place)
      if (since !== undefined && now - since < WAIT_DAYS * DAY) closed.push(o.ref.id)
    }
    if (closed.length && !this.waiting) log.warn('files', `[files] no stored original is removed for up to ${WAIT_DAYS} days: the versions of the files of ${closed.join(', ')} cannot be read`)
    this.waiting = closed.length > 0
    return this.waiting ? undefined : out
  }
  /** The last look at the versions did not see all of them (said once in the log). */
  private waiting = false
  /**
   * What a history folder lists: its newest version (a number no file ever gets to does not count: the box can write any), and the originals. None for a damaged list: nothing in it can be shown or restored any more.
   * Undefined when that cannot be told (the files folder is away, or something in it is closed to us): never the same as none.
   */
  private past(o: Owner, dir: () => string): { last: number; held: Held } | undefined {
    let raw: unknown
    try {
      const f = path.join(dir(), 'meta.json'), st = fs.lstatSync(f)
      if (st.isFile() && st.size <= JSON_MAX) {
        const b = readFileSafe(f, JSON_MAX)
        if (!b) return undefined
        try { raw = JSON.parse(b.toString('utf8')) } catch { /* damaged */ }
      }
    } catch (e) {
      if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '') || !fs.existsSync(o.files)) return undefined
    }
    const meta = listed(raw), id = (v: Listed): string | undefined => { const b = blobPart(v.x ?? {})?.blobId; return b && blobPath(this.root, b) ? b : undefined }
    return { last: Number(Object.keys(meta).filter((n) => n.length < 7).at(-1) ?? 0), held: newest(Object.fromEntries(Object.entries(meta).map(([n, v]) => [n, id(v)]))) }
  }
  /** The original of a row that is about to lose it becomes a version (an upload has none): the blob sweep would take it otherwise. Not when it is the newest one there already: that is what comes back. */
  private keepOriginal(o: Owner, e: Entry): void {
    const f = e.blobId && blobPath(this.root, e.blobId), st = f ? fs.statSync(f, { throwIfNoEntry: false }) : undefined
    if (!st || this.savedOriginal(o, e.path)?.blobId === e.blobId) return
    this.snap(o, e, { version: e.version, text: this.text(o, e).slice(0, MAX_TEXT), name: baseName(e.path), author: e.author === 'bot' ? 'agent' : 'owner', createdAt: e.updatedAt, label: 'original', x: blobPart({ ...e, size: st.size }) })
  }
  /** The newest original the versions of a file hold that is still stored. The box can write `.history`: nothing read from it is taken to be well-formed. */
  private savedOriginal(o: Owner, rel: string): (VersionBlob & { size: number }) | undefined {
    for (const v of Object.values(versionsIn(o.hist(rel))).reverse()) {
      const x = blobPart(v.x ?? {}), f = x && blobPath(this.root, x.blobId), st = f ? fs.statSync(f, { throwIfNoEntry: false }) : undefined
      if (x && st) return { ...x, size: st.size }
    }
    return undefined
  }
  /** Blob ids a trashed entry still points at (the blob sweep must keep them). */
  trashedBlobs(): string[] {
    return this.all().flatMap((o) => [...o.trashRecs.values()].map((r) => r.entry.blobId).filter((b): b is string => !!b))
  }

  // ---- the folder changed outside our own writes ----
  /**
   * Compare the folder with the index. An edit becomes a new version, a new file an entry, a vanished file goes to the trash
   * (from its last snapshot), and a vanished + appeared file with the same content is a move that keeps its id. Our own writes
   * match the hash and mtime recorded when we made them and are skipped. Synchronous, so it never interleaves with a write.
   */
  reconcile(ref: OwnerRef, by: By = {}): Change[] {
    const o = this.peek(ref)
    // No folder (it was moved away or its drive is not mounted): leave the index alone rather than read that as "everything was deleted".
    if (!o || !fs.existsSync(o.files)) return []
    const out: Change[] = []
    const disk = new Map<string, { rel: string; abs: string; st: fs.Stats }>()
    const partial: string[] = [] // folders not fully listed (too deep, too many files, unreadable, skipped): what is under them is not "gone"
    const walk = (dir: string, rel: string, depth: number) => {
      if (depth > 8 || disk.size > 20_000) return void partial.push(foldKey(rel))
      let ds: fs.Dirent[] = []
      try { ds = fs.readdirSync(dir, { withFileTypes: true }) } catch { return void partial.push(foldKey(rel)) }
      for (const d of ds) {
        if (d.name.startsWith('.') || JUNK.test(d.name) || d.isSymbolicLink()) continue
        const r = rel ? `${rel}/${d.name}` : d.name
        const abs = path.join(dir, d.name)
        if (d.isDirectory()) { if (d.name === 'node_modules') partial.push(foldKey(r)); else walk(abs, r, depth + 1) }
        else if (d.isFile()) { // fifos, sockets and devices are not files (isFile is false for them); two names that fold together keep the first
          const k = foldKey(r)
          if (disk.has(k)) { log.warn('files', `[files] "${r}" differs from "${disk.get(k)!.rel}" only in case or accents: not adopted`); continue }
          try { disk.set(k, { rel: r, abs, st: fs.lstatSync(abs) }) } catch { /* vanished */ }
        }
      }
    }
    walk(o.files, '', 1)
    const now = Date.now(), done = by.done === undefined ? undefined : foldKey(by.done)
    const gone: Entry[] = []
    const seen = new Set<string>()
    let waiting = false, touched = false
    for (const e of [...o.entries.values()]) {
      if (e.blobId) { // mostly index-only, but a file rewritten on disk under the same name (Claude Code, Finder) must not keep serving the old blob
        const k = foldKey(e.path), d = disk.get(k)
        seen.add(k)
        if (!d || (d.st.mtimeMs === e.mt && d.st.size === e.size)) continue
        if (now - d.st.mtimeMs < SETTLE_MS && k !== done) { waiting = true; continue } // still being written: look again once it is quiet
        const { h } = this.hash(d.abs, d.st, o.files)
        if (this.copyIs(o, d.rel, e.blobId)) { e.mt = d.st.mtimeMs; e.size = d.st.size; e.h = h; delete e.stale; touched = true; continue } // touched, not changed
        if (d.st.size > READ_MAX) { this.keepOriginal(o, e); this.respell(o, e, d.rel); e.kind = 'other'; delete e.blobId; delete e.pages; delete e.sheets; delete e.stale } // no new blob can be made from it: the file in the folder is the file now
        else e.stale = true // `adopted` re-extracts it; the old blob keeps serving until uploadFile swaps in the new one (that put clears the flag)
        e.size = d.st.size; e.mt = d.st.mtimeMs; e.h = h; e.updatedAt = now; e.version++
        if (by.source) e.source = by.source
        out.push({ type: 'edited', id: e.id, path: e.path })
        continue
      }
      const d = disk.get(foldKey(e.path))
      if (!d) {
        const k = foldKey(e.path)
        if (!partial.some((p) => p === '' || k.startsWith(`${p}/`))) gone.push(e)
        continue
      }
      seen.add(foldKey(e.path))
      if (this.respell(o, e, d.rel)) touched = true
      if (d.st.mtimeMs === e.mt && d.st.size === e.size) continue
      const { h, text } = this.hash(d.abs, d.st, o.files)
      e.mt = d.st.mtimeMs; e.size = d.st.size
      if (h === e.h) continue // touched, not changed
      e.h = h
      if (by.source) e.source = by.source // sticky: a file never gets cleaner by being edited
      if (e.kind === 'other' && text && textName(e.path)) e.kind = kindOnDisk(e.path, text) // a table or a note that was too long to read as text, and is not any more
      if (e.kind === 'other' || text === undefined) { e.updatedAt = now; e.version++; out.push({ type: 'edited', id: e.id, path: e.path }); continue }
      e.version++; e.updatedAt = now
      this.snap(o, e, { version: e.version, text, name: baseName(e.path), author: by.author === 'bot' ? 'agent' : 'owner', createdAt: now })
      out.push({ type: 'edited', id: e.id, path: e.path })
    }
    o.leftOut = 0
    const fresh = [...disk.entries()].filter(([k]) => !seen.has(k))
    for (const [, d] of fresh) {
      const { h, text } = this.hash(d.abs, d.st, o.files)
      const mv = gone.findIndex((g) => g.h === h && g.size === d.st.size)
      if (mv >= 0) { // same content under a new name: a move
        const g = gone.splice(mv, 1)[0]!
        this.moveHist(o, g.path, d.rel)
        o.drop(g.id); g.path = d.rel; g.mt = d.st.mtimeMs; o.add(g)
        out.push({ type: 'moved', id: g.id, path: g.path })
        continue
      }
      if (o.entries.size >= caps.files) { if (!o.leftOut++) log.warn('files', `[files] ${o.ref.id}: more than ${caps.files} files, "${d.rel}" and any after it are not adopted`); continue }
      const name = baseName(d.rel), past = this.past(o, () => o.hist(d.rel)) // after a damaged index the versions of its files are still there: they stay, and new ones are numbered after them
      const e: Entry = {
        id: crypto.randomUUID(), path: d.rel, kind: kindOnDisk(d.rel, text), version: (past?.last ?? 0) + 1, createdAt: now, updatedAt: now,
        author: by.author ?? 'owner', ...(by.source ? { source: by.source } : {}), size: d.st.size, h, mt: d.st.mtimeMs, held: past?.held,
      }
      o.add(e); this.byId.set(e.id, o)
      if (text !== undefined) this.snap(o, e, { version: e.version, text, name, author: by.author === 'bot' ? 'agent' : 'owner', createdAt: now })
      out.push({ type: 'created', id: e.id, path: e.path })
    }
    for (const g of gone) { // deleted outside: the last snapshot goes to the trash so it can be restored
      const latest = path.join(o.hist(g.path), String(g.version))
      const snapshot = g.kind === 'other' ? undefined : readFileSafe(latest, MAX_TEXT)
      const kept = snapshot ? undefined : this.savedOriginal(o, g.path)
      if (kept) { // it was too big to be stored itself (or, a table, too long to be kept as text) and had taken the place of a stored file: back to that one, which like any stored file does not go with its copy in the folder
        delete g.h; delete g.mt
        Object.assign(g, kept, { kind: kept.kind ?? byExt(baseName(g.path))?.fileKind ?? 'other', version: g.version + 1, updatedAt: now, ...(by.source ? { source: by.source } : {}) })
        out.push({ type: 'edited', id: g.id, path: g.path })
        continue
      }
      const t = path.join(o.trashDir, g.id)
      if (snapshot) {
        rmHeld(o.files, t)
        mkHeld(o.files, t)
        atomicWrite(path.join(t, 'data'), snapshot, o.files)
        moveHeld(o.files, o.hist(g.path), path.join(t, 'history'))
        o.trashRecs.set(g.id, { entry: g, deletedAt: now })
      } else rmHeld(o.files, o.hist(g.path))
      o.drop(g.id); this.byId.delete(g.id)
      out.push({ type: 'deleted', id: g.id, path: g.path })
    }
    if (out.length) {
      o.save()
      this.adopted?.(o.ref, out)
      for (const c of out) this.ctx.hub.publish('canvas', c.type === 'deleted' ? { type: 'deleted', id: c.id } : { type: 'updated', id: c.id, version: o.entries.get(c.id)?.version ?? 1 })
    } else if (fresh.length || gone.length || touched) o.save()
    if (waiting && !o.settle) { o.settle = setTimeout(() => { o.settle = undefined; try { this.reconcile(o.ref, by) } catch { /* the next watch pass retries */ } }, SETTLE_MS + 100); o.settle.unref() }
    return out
  }
  /** The folder spells its name differently now (only case or accents): so does the index, and its versions go along. */
  private respell(o: Owner, e: Entry, rel: string): boolean {
    if (rel === e.path) return false
    this.moveHist(o, e.path, rel)
    o.drop(e.id); e.path = rel; o.add(e)
    return true
  }
  /** Hash of a file; for text also its content (undefined text = binary or over the text cap). */
  private hash(abs: string, st: fs.Stats, root: string): { h: string; text?: string } {
    const d = byExt(path.basename(abs)) // a name that says PDF, Word, Excel or image is never text, whatever its bytes look like
    const opaque = !!d && d.kind !== 'text' && d.kind !== 'csv'
    if (st.size > MAX_TEXT) return { h: `big:${st.size}:${st.mtimeMs}` }
    try {
      const b = readFileSafe(abs, MAX_TEXT, root)
      if (!b) return { h: `err:${st.mtimeMs}:${st.size}` } // swapped for a link or a fifo meanwhile
      return { h: sha1(b), ...(opaque || b.includes(0) ? {} : { text: b.toString('utf8') }) }
    } catch { return { h: `err:${st.mtimeMs}` } }
  }
  /** Called with what a reconcile found (new files, edits, moves, deletes): the plugin extracts text from dropped PDFs and images here. */
  adopted?: (ref: OwnerRef, changes: Change[]) => void
  /** A tainted turn just ended: for the next `ms`, files that appear without a running turn are attributed to it (a process it left in the box). */
  noteTaint(ref: OwnerRef, source: string, ms = TAINT_WINDOW_MS): void { const o = this.peek(ref); if (o) o.tainted = { source, until: Date.now() + ms } }
  /** A source a plugin vouches the Bot's folder is exposed to beyond the turn window (the box's own disk can hold untrusted bytes for as long as it lives): files that appear with no turn to blame carry it. */
  ambient?: (ref: OwnerRef) => string | undefined
  /** Reconcile every owner (boot, and the safety net if watching is unavailable). */
  reconcileAll(by: By = {}): Change[] { return this.all().flatMap((o) => this.reconcile(o.ref, by.source ? by : this.viaAmbient(o.ref, by))) }
  private viaAmbient(ref: OwnerRef, by: By): By { const source = this.ambient?.(ref); return source ? { author: 'bot', source } : by }

  // ---- watching ----
  private watching?: (o: Owner) => void
  /**
   * fs.watch on every owner folder. Events are batched: one reconcile after `debounceMs` of quiet, and at most `maxWaitMs` after
   * the first event of a burst (a `git checkout` of a thousand files is one pass, a log that never stops writing does not starve
   * it). A Bot that is mid-turn is left alone until its turn ends (so what its shell wrote is attributed in the turn's end hook),
   * at most `maxHoldMs`; after that nobody knows who wrote it, so it is marked `unknown-source` (untrusted, reading it taints).
   * Likewise anything that appears while no turn runs but within TAINT_WINDOW_MS of a tainted turn (a background process the
   * box kept running) carries that turn's source. Returns the stop function.
   */
  watch(o: { debounceMs?: number; maxHoldMs?: number; maxWaitMs?: number } = {}): () => void {
    const debounce = o.debounceMs ?? 300, maxHold = o.maxHoldMs ?? 300_000, maxWait = o.maxWaitMs ?? 5_000
    const arm = (ow: Owner) => {
      clearTimeout(ow.timer)
      const now = Date.now()
      ow.since ||= now
      const held = busy(this.ctx, ow)
      ow.timer = setTimeout(() => {
        const now = Date.now()
        if (busy(this.ctx, ow) && now - ow.since < maxHold) return arm(ow)
        const unattributed = busy(this.ctx, ow)
        ow.since = 0
        const by: By = unattributed ? { author: 'bot', source: UNKNOWN_SOURCE } : ow.tainted && now < ow.tainted.until ? { author: 'bot', source: ow.tainted.source } : this.viaAmbient(ow.ref, {})
        try { this.reconcile(ow.ref, by) } catch (e) { log.warn('files', '[files] watch reconcile failed:', { extra: (e as Error).message }) }
      }, held ? 1000 : Math.max(0, Math.min(debounce, ow.since + maxWait - now)))
      ow.timer.unref()
    }
    const attach = (ow: Owner) => {
      if (ow.watcher || !fs.existsSync(ow.files)) return
      try {
        ow.watcher = fs.watch(ow.files, { recursive: true, persistent: false }, (_ev, name) => {
          if (name && String(name).split(/[\\/]/).some((s) => s.startsWith('.') || JUNK.test(s))) return // .history, .trash and our own temp files
          arm(ow)
        })
        ow.watcher.on('error', () => { ow.watcher?.close(); ow.watcher = undefined })
      } catch { /* no recursive watch here: the periodic reconcile below covers it */ }
    }
    this.watching = attach
    for (const ow of this.all()) attach(ow)
    const poll = setInterval(() => { for (const ow of this.all()) { attach(ow); if (!ow.watcher) arm(ow) } }, 15_000)
    poll.unref()
    const stop = () => {
      clearInterval(poll)
      this.watching = undefined
      for (const ow of this.owners.values()) { ow.watcher?.close(); ow.watcher = undefined; clearTimeout(ow.timer); clearTimeout(ow.settle) }
    }
    return stop
  }
}
/** A text file too long (or impossible) to read as text: its row says '' although the file on disk is not empty. Takes a row with its text (`get`, not `meta`). */
export const unread = (f: Pick<BotFile, 'text' | 'size' | 'blobId'>): boolean => !f.blobId && !f.text && !!f.size
const busy = (ctx: Pick<Ctx, 'agents'>, ow: Owner) => !ow.ref.shared && (ctx.agents.get(ow.ref.id)?.status ?? 'idle') !== 'idle'

const stores = new CtxWeakMap<FileStore>()
/** The disk store of a Ctx: one per server, loaded lazily from `<dataRoot>/bots` and `<dataRoot>/crews`. */
export function diskFiles(ctx: Ctx): FileStore {
  let s = stores.get(ctx)
  if (!s) stores.set(ctx, (s = new FileStore(ctx)))
  return s
}
