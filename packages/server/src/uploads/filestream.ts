import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { assertRoomFor, diskError } from './blobs.js'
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
