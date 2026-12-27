import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { assertRoomFor, diskError, roomWatch } from './blobs.js'
import { MB } from './limits.js'

/** An open file and its size, or undefined when it is not there or may not be read. */
export type Opener = () => { fd: number; size: number } | undefined
/** Opens a file of the server's own (the blob store, a media folder), never through a link. */
export const opener = (file: string): Opener => () => {
  let fd: number | undefined
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0))
    const st = fs.fstatSync(fd)
    if (st.isFile()) return { fd, size: st.size }
  } catch { /* refused below */ }
  if (fd !== undefined) fs.closeSync(fd)
  return undefined
}
/** A file as a response body, a chunk at a time (it can be any size). Opened when the first chunk is asked for, so an answer nobody reads holds nothing open. */
export function fileStream(open: Opener): { size: number; body: ReadableStream<Uint8Array> } | undefined {
  const now = open()
  if (!now) return undefined
  fs.closeSync(now.fd)
  let f: ReturnType<Opener>, left = now.size
  const close = () => { if (f) fs.closeSync(f.fd); f = undefined }
  return { size: now.size, body: new ReadableStream<Uint8Array>({
    pull(ctl) {
      try {
        f ??= open()
        const b = Buffer.allocUnsafe(Math.min(left, MB)), n = f && left ? fs.readSync(f.fd, b, 0, b.length, null) : 0
        if (!f || (left && !n)) throw new Error('The file changed while it was being read')
        left -= n
        if (n) ctl.enqueue(b.subarray(0, n))
        if (!left) { close(); ctl.close() }
      } catch (e) { close(); ctl.error(e) }
    },
    cancel: close,
  }, { highWaterMark: 0 }) }
}

/** `length` bytes of an open file from `offset` (fewer at its end). */
export async function readAt(fd: number, offset: number, length: number): Promise<Buffer> {
  const b = Buffer.allocUnsafe(length)
  let n = 0
  while (n < length) {
    const k = await new Promise<number>((ok, no) => fs.read(fd, b, n, length - n, offset + n, (e, r) => (e ? no(e) : ok(r))))
    if (!k) break
    n += k
  }
  return b.subarray(0, n)
}
/** Write an open file to `dst` without holding it or the server up: a new file unless `replace`, whole or not at all. `see` gets each piece first and may throw to stop it. */
export async function saveOpen(f: { fd: number; size: number }, dst: string, o: { mode: number; replace: boolean; see?: (b: Buffer) => void }): Promise<number> {
  const { dir, tmp } = beside(dst), at = o.replace ? tmp : dst, room = roomWatch(dir)
  let out: fs.promises.FileHandle | undefined, n = 0
  try {
    assertRoomFor(dir, f.size)
    out = await fs.promises.open(at, 'wx', o.mode)
    for (let b: Buffer; (b = await readAt(f.fd, n, MB)).length; n += b.length) { o.see?.(b); room(b.length); await out.writeFile(b) } // on a handle this appends, and never writes short
    await out.close()
    if (o.replace) fs.renameSync(tmp, dst)
    return n
  } catch (e) { await out?.close().catch(() => {}); if (out) fs.rmSync(at, { force: true }); throw diskError(e, dir) }
}

const beside = (dst: string) => { const dir = path.dirname(dst); return { dir, tmp: path.join(dir, `.part-${crypto.randomUUID()}.tmp`) } }
/**
 * Copy one of the server's own files to `dst` (its folder must exist): free space is checked first, a full disk is said in plain
 * words, and `dst` only ever holds the whole file (a failed copy leaves nothing behind). A clone where the disk can do that.
 */
export function copyWhole(src: string, dst: string, mode?: number): void {
  const { dir, tmp } = beside(dst)
  try {
    assertRoomFor(dir, fs.statSync(src).size)
    fs.copyFileSync(src, tmp, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL)
    if (mode !== undefined) fs.chmodSync(tmp, mode)
    fs.renameSync(tmp, dst)
  } catch (e) { fs.rmSync(tmp, { force: true }); throw diskError(e, dir) }
}
/** The same without holding up the server: for a file big enough that a copy takes seconds. */
export async function copyWholeAsync(src: string, dst: string, mode?: number): Promise<void> {
  const { dir, tmp } = beside(dst)
  try {
    assertRoomFor(dir, fs.statSync(src).size)
    await fs.promises.copyFile(src, tmp, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL)
    if (mode !== undefined) fs.chmodSync(tmp, mode)
    fs.renameSync(tmp, dst)
  } catch (e) { fs.rmSync(tmp, { force: true }); throw diskError(e, dir) }
}
