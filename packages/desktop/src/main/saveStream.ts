import { randomBytes } from 'node:crypto'
import { mkdirSync, statfsSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import path from 'node:path'

const MB = 1_048_576
/** The disk keeps at least this much free, the same rule the server has (uploads/limits.ts DISK_MIN_FREE). */
export const MIN_FREE = 500 * MB
const CHECK_EVERY = 16 * MB
/** Free bytes under `dir` (Infinity when that cannot be told: let the write fail on its own). An object so a test can fake a full disk. */
export const disk = { free: (dir: string): number => { try { const s = statfsSync(dir); return s.bavail * s.bsize } catch { return Infinity } } }
export const NO_ROOM = 'The disk is nearly full, so the file was not saved. Free some space and try again.'
const NOT_WHOLE = 'The file did not arrive whole. Try again.'
const full = (e: unknown): boolean => ['ENOSPC', 'EDQUOT'].includes((e as NodeJS.ErrnoException)?.code ?? '')
/** Whether `more` bytes can be written under `dir` with room to spare. */
export const hasRoom = (dir: string, more = 0): boolean => disk.free(dir) >= MIN_FREE + more

/** Write `src` to `file` a chunk at a time, whatever its size: `file` only ever holds the whole thing, and a failure leaves nothing behind. */
export async function streamToFile(file: string, src: AsyncIterable<Uint8Array>, size = 0): Promise<number> {
  const dir = path.dirname(file), tmp = path.join(dir, `.tabs-${randomBytes(6).toString('hex')}.part`)
  mkdirSync(dir, { recursive: true })
  if (!hasRoom(dir, size)) throw new Error(NO_ROOM)
  const fh = await open(tmp, 'wx', 0o600)
  let n = 0, since = 0
  try {
    for await (const c of src) {
      if ((since += c.length) >= CHECK_EVERY) { since = 0; if (!hasRoom(dir)) throw new Error(NO_ROOM) }
      for (let at = 0; at < c.length;) at += (await fh.write(c, at)).bytesWritten
      n += c.length
    }
    if (size && n !== size) throw new Error(NOT_WHOLE)
    await fh.chmod(0o644)
    await fh.close()
    await rename(tmp, file)
    return n
  } catch (e) {
    await fh.close().catch(() => {})
    await rm(tmp, { force: true })
    throw full(e) ? new Error(NO_ROOM) : e instanceof TypeError ? new Error(NOT_WHOLE) : e // undici's TypeError: the connection ended on the way
  }
}

/** One answer of the app's own server, streamed to `file`. `path`: an address on that server, never another one. */
export async function fetchToFile(file: string, base: string, token: string | Promise<string>, urlPath: string): Promise<number> {
  const r = await Promise.resolve(token).then((t) => fetch(new URL(urlPath, base), { headers: { authorization: `Bearer ${t}` } })).catch(() => { throw new Error("Tabs can't reach its server, so the file was not saved. Try again in a moment.") })
  if (!r.ok || !r.body) { await r.body?.cancel().catch(() => {}); throw new Error(r.status === 404 ? 'The original file is gone.' : `Could not load the file (${r.status})`) }
  return streamToFile(file, r.body as unknown as AsyncIterable<Uint8Array>, r.headers.get('content-encoding') ? 0 : Number(r.headers.get('content-length')) || 0)
}
