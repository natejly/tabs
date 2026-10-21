import crypto from 'node:crypto'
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
    fs.writeFileSync(tmp, bytes, { mode: 0o600 })
    fs.renameSync(tmp, f)
  }
  return id
}
export const readBlob = (root: string, id: string): Buffer | undefined => {
  if (!ID.test(id)) return undefined
  try { return fs.readFileSync(path.join(dir(root), id)) } catch { return undefined }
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
  try { // the extracted text cached next to a blob goes with it
    for (const f of fs.readdirSync(path.join(root, 'blobtext'))) if (!referenced.has(f.replace(/\.txt$/, ''))) fs.rmSync(path.join(root, 'blobtext', f), { force: true })
  } catch { /* no cache yet */ }
  return n
}

/** Free bytes under `dir`; a seam so tests can fake a full disk. */
export const disk = { free: (dir: string): number => { const s = fs.statfsSync(dir); return s.bavail * s.bsize } }
/** The only size-related refusal: the disk is actually nearly full (free < max(500 MB, 2x what is coming)). */
export function assertRoom(root: string, incoming = 0): void {
  fs.mkdirSync(dir(root), { recursive: true, mode: 0o700 })
  const need = Math.max(DISK_MIN_FREE, 2 * incoming)
  let free = Infinity
  try { free = disk.free(dir(root)) } catch { /* no statfs: let the write fail on its own */ }
  if (free < need) throw new HttpError(507, `The disk is nearly full (${Math.floor(free / MB)} MB free, ${Math.ceil(need / MB)} MB needed). Free some space and try again.`)
}

/** An upload written to a temp file in the blob dir, hashed on the way; `commitBlob` renames it to its content address. */
export interface Staged { path: string; size: number; sha256: string }
/** Stream `src` to disk (backpressure via awaited writes, so memory stays at one chunk). The temp file is removed on any error or abort. */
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
  const h = crypto.createHash('sha256')
  let size = 0
  return {
    async write(c: Uint8Array) { h.update(c); size += c.length; await fh.write(c) },
    async finish(): Promise<Staged> { await fh.close(); return { path: p, size, sha256: h.digest('hex') } },
    async abort() { await fh.close().catch(() => {}); fs.rmSync(p, { force: true }) },
  }
}
/** Move a staged upload into the store (dedupe: an identical blob already there wins and the temp goes). */
export function commitBlob(root: string, s: Staged): string {
  const f = path.join(dir(root), s.sha256)
  if (fs.existsSync(f)) fs.rmSync(s.path, { force: true })
  else fs.renameSync(s.path, f)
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
