import crypto from 'node:crypto'
import { trackIo } from '../iometer.js'
import fs from 'node:fs'
import path from 'node:path'
import { DISK_MIN_FREE, MB } from './limits.js'
import { HttpError } from '../util.js'

const ID = /^[0-9a-f]{64}$/
const dir = (root: string) => path.join(root, 'blobs')
export const sha256 = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')

/** Content-addressed: returns the sha256, writing only when it is new. */
export function putBlob(root: string, bytes: Buffer): string {
  const id = sha256(bytes)
  const f = path.join(dir(root), id)
  if (!fs.existsSync(f)) {
    fs.mkdirSync(dir(root), { recursive: true, mode: 0o700 })
    const tmp = `${f}.${process.pid}.tmp`
    if (bytes.length >= CHECK_EVERY) assertRoomFor(root, bytes.length)
    try { fs.writeFileSync(tmp, bytes, { mode: 0o600 }); fs.renameSync(tmp, f) } catch (e) { fs.rmSync(tmp, { force: true }); throw diskError(e, root) }
    trackIo('blob.write', 'write', bytes.length)
  }
  return id
}
/** Where a stored original lives on disk (undefined for an id that is not a content address). */
export const blobPath = (root: string, id: string): string | undefined => (ID.test(id) ? path.join(dir(root), id) : undefined)
export const readBlob = (root: string, id: string): Buffer | undefined => {
  if (!ID.test(id)) return undefined
  try { return fs.readFileSync(path.join(dir(root), id)) } catch { return undefined }
}
/** Its size in bytes; undefined when it is not stored. For a caller that holds the whole original: uploads have no size limit, so look before `readBlob`. */
export const blobSize = (root: string, id: string): number | undefined => {
  const f = blobPath(root, id)
  try { return f ? fs.statSync(f).size : undefined } catch { return undefined }
}
/** Delete every blob not in `referenced`; returns how many went. */
export function sweepBlobs(root: string, referenced: Set<string>): number {
  let n = 0
  let names: string[] = []
  try { names = fs.readdirSync(dir(root)) } catch { return 0 }
  for (const f of names) {
    if (f.startsWith('.up-')) { try { if (Date.now() - fs.statSync(path.join(dir(root), f)).mtimeMs > 3_600_000) fs.rmSync(path.join(dir(root), f), { force: true }) } catch { /* gone */ } continue }
    if (ID.test(f) && !referenced.has(f)) { fs.rmSync(path.join(dir(root), f), { force: true }); n++ }
  }
  // the extracted text cached next to a blob goes with it (blobtext: the row's preview; blobfull: the whole text, made on demand)
  for (const d of ['blobtext', 'blobfull']) {
    try { for (const f of fs.readdirSync(path.join(root, d))) if (!referenced.has(f.replace(/\.txt$/, ''))) fs.rmSync(path.join(root, d, f), { force: true }) } catch { /* no cache yet */ }
  }
  return n
}

/** Free bytes under `dir`; a seam so tests can fake a full disk. */
export const disk = { free: (dir: string): number => { const s = fs.statfsSync(dir); return s.bavail * s.bsize } }
/** Free bytes, or Infinity when statfs can't tell (let the write fail on its own). */
export const freeBytes = (dir: string): number => { try { return disk.free(dir) } catch { return Infinity } }
const noRoom = (free: number, need = DISK_MIN_FREE) => new HttpError(507, need > 2 * DISK_MIN_FREE && free >= DISK_MIN_FREE
  ? `There is not enough free disk space for this file (${Math.floor(free / MB)} MB free, ${Math.ceil(need / MB)} MB needed). Free some space and try again.`
  : `The disk is nearly full (${Math.floor(free / MB)} MB free, ${Math.ceil(need / MB)} MB needed). Free some space and try again.`)
/** The only size-related refusal: the disk is actually nearly full (free < max(500 MB, 2x what is coming)). */
export function assertRoom(root: string, incoming = 0): void {
  fs.mkdirSync(dir(root), { recursive: true, mode: 0o700 })
  const need = Math.max(DISK_MIN_FREE, 2 * incoming)
  const free = freeBytes(dir(root))
  if (free < need) throw noRoom(free, need)
}
/** Before one copy of `size` bytes into `at` (an existing folder): the disk must keep DISK_MIN_FREE after it. */
export function assertRoomFor(at: string, size: number): void {
  const free = freeBytes(at)
  if (free < DISK_MIN_FREE + size) throw noRoom(free, DISK_MIN_FREE + size)
}
const CHECK_EVERY = 16 * MB
/** For a write whose length is unknown, or only claimed: call it with each chunk's length. Throws when the disk is down to DISK_MIN_FREE. */
export function roomWatch(at: string): (n: number) => void {
  let since = 0
  return (n) => {
    if ((since += n) < CHECK_EVERY) return
    since = 0
    const free = freeBytes(at)
    if (free < DISK_MIN_FREE) throw noRoom(free)
  }
}
/** A write that failed because the disk filled up, in words the owner can act on; any other error as it is. */
export const diskError = (e: unknown, at: string): unknown => (['ENOSPC', 'EDQUOT'].includes((e as NodeJS.ErrnoException)?.code ?? '') ? noRoom(Math.min(freeBytes(at), DISK_MIN_FREE)) : e)

/** An upload written to a temp file in the blob dir, hashed on the way; `commitBlob` renames it to its content address. */
export interface Staged { path: string; size: number; sha256: string }
/** Stream `src` to disk (free space is checked as it goes; backpressure via awaited writes, so memory stays at one chunk). The temp file is removed on any error or abort. */
export async function stageStream(root: string, src: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): Promise<Staged> {
  fs.mkdirSync(dir(root), { recursive: true, mode: 0o700 })
  const sink = await openSink(root)
  try {
    for await (const c of src) await sink.write(c)
    return await sink.finish()
  } catch (e) { await sink.abort(); throw e }
}
export const stageBuffer = (root: string, b: Buffer): Promise<Staged> => stageStream(root, [b])
/** Incremental form of `stageStream` for the multipart parser. */
export async function openSink(root: string) {
  fs.mkdirSync(dir(root), { recursive: true, mode: 0o700 })
  const p = path.join(dir(root), `.up-${crypto.randomUUID()}.tmp`)
  const fh = await fs.promises.open(p, 'w', 0o600)
  const h = crypto.createHash('sha256'), room = roomWatch(dir(root))
  let size = 0
  return {
    async write(c: Uint8Array) {
      room(c.length)
      h.update(c); size += c.length
      try { for (let at = 0; at < c.length;) at += (await fh.write(c, at)).bytesWritten } catch (e) { throw diskError(e, dir(root)) } // a disk that fills up can write short before it fails
    },
    async finish(): Promise<Staged> { try { await fh.close() } catch (e) { throw diskError(e, dir(root)) } return { path: p, size, sha256: h.digest('hex') } },
    async abort() { await fh.close().catch(() => {}); fs.rmSync(p, { force: true }) },
  }
}
/** sha256 of a file, streamed. */
export const hashFile = async (file: string): Promise<string> => {
  const h = crypto.createHash('sha256')
  for await (const c of fs.createReadStream(file)) h.update(c)
  return h.digest('hex')
}
/**
 * Move a staged upload into the store. The temp file is re-read and its hash checked against the one computed while writing, so a
 * short or corrupted write can never be filed under a content address (it is removed and the call throws). An identical blob already
 * there wins and the temp goes. The exists-check and rename run together with no await between them, so concurrent identical
 * commits cannot race: the first renames, the rest see it and drop their temp.
 */
export async function commitBlob(root: string, s: Staged): Promise<string> {
  const f = path.join(dir(root), s.sha256)
  if (!fs.existsSync(f)) {
    let ok = false
    try { ok = fs.statSync(s.path).size === s.size && (await hashFile(s.path)) === s.sha256 } catch { /* gone: not ok */ }
    if (!ok) { fs.rmSync(s.path, { force: true }); throw new HttpError(500, 'The upload did not reach the disk intact. Try again.') }
  }
  if (fs.existsSync(f)) fs.rmSync(s.path, { force: true })
  else { fs.renameSync(s.path, f); trackIo('blob.write', 'write', s.size) }
  return s.sha256
}
export const discardStaged = (s: Staged): void => fs.rmSync(s.path, { force: true })
/** Bytes [start, start+len) of a file, without reading the rest. */
export function readRange(file: string, start: number, len: number): Buffer {
  const fd = fs.openSync(file, 'r')
  try {
    const b = Buffer.alloc(len)
    const n = fs.readSync(fd, b, 0, len, start)
    return b.subarray(0, n)
  } finally { fs.closeSync(fd) }
}
