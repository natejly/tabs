import fs from 'node:fs'
import path from 'node:path'
import { inFolder, inFolderAsync, openRegular, removeHeld } from '../../regularfile.js'
import { assertRoomFor, diskError, roomWatch } from '../../uploads/blobs.js'

/**
 * Where Bot and crew files live on disk, and the one place that decides whether a relative path may be touched.
 * The folder name for shared (crew/section) files is SHARED_DIR and nothing else spells it.
 */
export const SHARED_DIR = 'crews'
export const BOT_DIR = 'bots'
/** Where a Bot's files folder appears in its box. */
export const BOX_FILES = '/home/box/files'
/** A tool path starting with this addresses the files shared with the chat's crew rather than the Bot's own. */
export const SHARED_PREFIX = '@crew/'
export const MAX_DEPTH = 8, MAX_NAME = 200, MAX_PATH = 600
/** File systems cap a name at 255 bytes (APFS, ext4); 240 leaves room for " (restored 2)" and the like. CJK names hit this long before MAX_NAME chars. */
export const MAX_NAME_BYTES = 240
const bytesOf = (s: string) => Buffer.byteLength(s)

const ID = /^[A-Za-z0-9_-]{1,80}$/
export interface OwnerRef { id: string; shared: boolean }
/** `<dataRoot>/bots/<id>` or `<dataRoot>/crews/<id>`; throws for an id that is not a plain token. */
export function ownerDir(dataRoot: string, o: OwnerRef): string {
  if (!ID.test(o.id)) throw new Error('Bad owner id')
  return path.join(dataRoot, o.shared ? SHARED_DIR : BOT_DIR, o.id)
}
export const filesDir = (dataRoot: string, o: OwnerRef) => path.join(ownerDir(dataRoot, o), 'files')
/** Outside the folder on purpose: the Bot's box can write the folder, and the index holds the taint markers. */
export const indexFile = (dataRoot: string, o: OwnerRef) => path.join(ownerDir(dataRoot, o), 'files.index.json')

const BIDI = /[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g
/** Case and Unicode-normalisation insensitive identity of a relative path (APFS treats these as the same file). */
export const foldKey = (rel: string): string => rel.normalize('NFC').toLowerCase()

/** One name: control chars out, at most MAX_NAME chars with the extension kept. */
export function cleanSegment(s: string): string {
  const base = s.normalize('NFC').replace(BIDI, '').replace(/[ .]+$/, '').trim()
  if (base.length <= MAX_NAME && bytesOf(base) <= MAX_NAME_BYTES) return base
  const ext = /\.[a-z0-9]{1,8}$/i.exec(base)?.[0] ?? ''
  let head = Array.from(base.slice(0, base.length - ext.length)).slice(0, MAX_NAME - ext.length)
  while (head.length && bytesOf(head.join('')) + bytesOf(ext) > MAX_NAME_BYTES) head.pop()
  return head.join('') + ext
}

/**
 * A relative path the owner or a Bot typed, made safe or refused with an owner-readable Error. Rejects absolute paths, `..`,
 * backslashes, NUL, and any name starting with a dot (that also keeps `.history` and `.trash` unreachable, in any casing).
 */
export function cleanRel(input: unknown, refuseLong = true): string {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Give a file path')
  if (input.includes('\0')) throw new Error('A path cannot contain a NUL character')
  if (input.includes('\\')) throw new Error('Use / between folders, not \\')
  if (/^(\/|~|[A-Za-z]:)/.test(input.trim())) throw new Error('Use a path inside the Bot\'s files folder, not an absolute path')
  const out: string[] = []
  for (const raw of input.split('/')) {
    const seg = raw.trim()
    if (!seg || seg === '.') continue
    if (seg === '..') throw new Error('A path cannot contain ".."')
    if (refuseLong && (seg.length > MAX_NAME || bytesOf(seg) > MAX_NAME_BYTES)) throw new Error(`name is too long (max ${MAX_NAME} characters)`)
    const c = cleanSegment(seg)
    if (!c) throw new Error('Empty file name')
    if (c.startsWith('.')) throw new Error('Names cannot start with a dot')
    out.push(c)
  }
  if (!out.length) throw new Error('Give a file path')
  if (out.length > MAX_DEPTH) throw new Error(`At most ${MAX_DEPTH} folders deep`)
  const rel = out.join('/')
  if (rel.length > MAX_PATH) throw new Error('That path is too long')
  return rel
}

export const baseName = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1)
export const dirName = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')

/**
 * Absolute path of `rel` under `root` after lstat-ing every existing component: a symlink anywhere (or a file where a folder is
 * needed) is refused, and an existing component that differs only in case or normalisation is spelled the way it exists, so
 * `Notes.md` and `notes.md` are one file on every filesystem. With `make`, missing parent folders are created (world-readable folders).
 * Returns the canonical relative path too.
 */
export function resolveIn(root: string, rel: string, make = false): { abs: string; rel: string } {
  const segs = cleanRel(rel, false).split('/')
  let rootSt = fs.lstatSync(root, { throwIfNoEntry: false })
  if (!rootSt && make) { fs.mkdirSync(root, { recursive: true, mode: 0o755 }); rootSt = fs.lstatSync(root) }
  if (rootSt?.isSymbolicLink() || (rootSt && !rootSt.isDirectory())) throw new Error('The files folder is not a plain folder')
  let cur = root
  const real: string[] = []
  for (const [i, seg] of segs.entries()) {
    const last = i === segs.length - 1
    let name = seg
    let names: string[] = []
    try { names = fs.readdirSync(cur) } catch { /* missing: nothing exists below */ }
    const key = foldKey(seg)
    const hit = names.find((n) => n === seg) ?? names.find((n) => foldKey(n) === key)
    if (hit) name = hit
    const next = path.join(cur, name)
    const st = fs.lstatSync(next, { throwIfNoEntry: false })
    if (st) {
      if (st.isSymbolicLink()) throw new Error(`"${segs.slice(0, i + 1).join('/')}" is a symbolic link; links are not followed`)
      if (!last && !st.isDirectory()) throw new Error(`"${segs.slice(0, i + 1).join('/')}" is a file, not a folder`)
    } else if (!last && make) {
      held(next, root, (p) => fs.mkdirSync(p, { mode: 0o755 }))
    }
    real.push(name)
    cur = next
  }
  return { abs: cur, rel: real.join('/') }
}

/** Does `abs` sit inside `root` (no escaping through `..`)? A belt-and-braces check next to resolveIn. */
export const inside = (root: string, abs: string): boolean => {
  const r = path.relative(root, abs)
  return !!r && !r.startsWith('..') && !path.isAbsolute(r)
}

/** Throws unless the real location of `dir` is the files folder or below it: a last look before a write or move, in case a parent was swapped for a link meanwhile. */
export function assertUnder(root: string, dir: string): void {
  const r = fs.realpathSync.native(root), d = fs.realpathSync.native(dir)
  if (d !== r && !d.startsWith(r + path.sep)) throw new Error('Refusing to touch anything outside the files folder')
}

/** The files folder `abs` is in, by its spelling (see filesDir). */
const filesRootOf = (abs: string): string | undefined => {
  const s = abs.split(path.sep), i = s.findIndex((x, n) => (x === BOT_DIR || x === SHARED_DIR) && ID.test(s[n + 1] ?? '') && s[n + 2] === 'files')
  return i > 0 && s.length > i + 3 ? s.slice(0, i + 3).join(path.sep) : undefined
}
/** `abs` with the files folder it is in spelled as its real path. What is above that folder is ours; below it the box can change any name at any time, so no name there is resolved. */
function placed(abs: string, root = filesRootOf(abs)): string {
  if (!root || !inside(root, abs)) throw new Error('Refusing to touch anything outside the files folder')
  return path.join(fs.realpathSync.native(root), path.relative(root, abs))
}

/** Runs `f` with a name for `abs` (in the files folder `root`) that keeps meaning this name in this very folder, also when a folder above it is replaced meanwhile. */
export function held<T>(abs: string, root: string, f: (p: string) => T): T {
  const at = placed(abs, root)
  return inFolder(path.dirname(at), (dir) => f(path.join(dir, path.basename(at))))
}
/** The same until the promise of `f` is settled: for a copy too big to hold up the server. */
export async function heldAsync<T>(abs: string, root: string, f: (p: string) => Promise<T>): Promise<T> {
  const at = placed(abs, root)
  return inFolderAsync(path.dirname(at), (dir) => f(path.join(dir, path.basename(at))))
}
/** Removes `abs` with everything in it, by the folders that are there now. A missing one is nothing to remove. */
export const rmHeld = (root: string, abs: string): void => { try { held(abs, root, (p) => removeHeld(p)) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e } }
/** Makes the folder `abs` and those above it, each in the folder that was checked. Anything but a folder on the way is refused. */
export function mkHeld(root: string, abs: string): void {
  fs.mkdirSync(root, { recursive: true, mode: 0o755 })
  let at = root
  for (const s of path.relative(root, abs).split(path.sep)) held((at = path.join(at, s)), root, (p) => { if (!fs.lstatSync(p, { throwIfNoEntry: false })?.isDirectory()) fs.mkdirSync(p, { mode: 0o755 }) })
}

/**
 * Open a regular file the Bot's box could have swapped: never follows a link at the end or in a folder above it, never blocks on a fifo,
 * and refuses anything that is not a regular file. The caller closes `fd`. Undefined when it is refused or missing, and for a path that is in no files folder.
 * `root`: the folder no link may be below, when it is not the files folder `abs` spells. A file of the server's own needs it.
 */
export function openFileSafe(abs: string, root?: string): { fd: number; size: number } | undefined {
  let fd: number | undefined
  try {
    fd = openRegular(placed(abs, root), fs.constants.O_RDONLY, { hardLinks: true })
    return { fd, size: fs.fstatSync(fd).size }
  } catch { /* refused below */ }
  if (fd !== undefined) fs.closeSync(fd)
  return undefined
}

/** The bytes of such a file (see `openFileSafe`). Undefined when it is refused, unreadable or over `max` bytes: that is not an empty file, so never store or serve it as one. */
export function readFileSafe(abs: string, max = Infinity, root?: string): Buffer | undefined {
  const f = openFileSafe(abs, root)
  if (!f) return undefined
  try { return f.size > max ? undefined : fs.readFileSync(f.fd) } catch { return undefined } finally { fs.closeSync(f.fd) }
}

const CHUNK = 1_048_576
/** Whether such a file holds the same bytes as `ours` (a file of the server's own), at any size, a chunk at a time. */
export function sameBytes(abs: string, ours: string, root?: string): boolean {
  const a = openFileSafe(abs, root), b = a && openFileSafe(ours, path.dirname(ours))
  try {
    if (!a || !b || a.size !== b.size) return false
    const x = Buffer.allocUnsafe(Math.min(CHUNK, a.size)), y = Buffer.allocUnsafe(x.length)
    for (let left = a.size; left > 0;) {
      const n = fs.readSync(a.fd, x, 0, Math.min(x.length, left), null)
      if (!n) return false // cut short meanwhile
      for (let got = 0, k; got < n; got += k) if (!(k = fs.readSync(b.fd, y, got, n - got, null))) return false
      if (x.compare(y, 0, n, 0, n)) return false
      left -= n
    }
    return true
  } catch { return false } finally { if (a) fs.closeSync(a.fd); if (b) fs.closeSync(b.fd) }
}
/**
 * Copy such a file of any size to `dest`, in the files folder `root`, which must not exist yet, a chunk at a time and with the free space checked.
 * Throws when it cannot be read or does not fit; nothing half-written stays. `from`: the folder no link may be below on the way to `abs`, when it is not `root`.
 */
export function copyFileSafe(abs: string, dest: string, root: string, from = root): void {
  const f = openFileSafe(abs, from)
  if (!f) throw new Error('That file could not be read')
  try {
    held(dest, root, (to) => {
      const dir = path.dirname(to)
      let out: number | undefined
      try {
        assertRoomFor(dir, f.size)
        out = fs.openSync(to, 'wx')
        const b = Buffer.allocUnsafe(CHUNK), room = roomWatch(dir) // it may still grow while it is read
        for (let n; (n = fs.readSync(f.fd, b, 0, CHUNK, null)) > 0;) { room(n); fs.writeFileSync(out, b.subarray(0, n)) } // on a descriptor this appends, and never writes short
      } catch (e) { if (out !== undefined) fs.rmSync(to, { force: true }); throw diskError(e, dir) } finally { if (out !== undefined) fs.closeSync(out) }
    })
  } finally { fs.closeSync(f.fd) }
}
