import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { MAX_FILE_BYTES, TRANSFER_CHUNK_BYTES } from '@boathouse/protocol'

/**
 * Daemon side of a chunked upload: bytes are appended to `<target>.partial-<transferId>` (same directory, so the final rename is
 * atomic) and the file's size IS the offset the daemon holds. That makes every chunk idempotent by offset and lets a restarted
 * daemon resume from the partial file with no extra state:
 *   offset == held   append
 *   offset <  held   the overlap must match what is stored (a resend after a lost ack), the rest appends
 *   offset >  held   refused with the held offset, so the sender resumes from there
 * The caller (executor) has already run the permission, scope and deny-path checks on `path`; they are repeated per chunk, not just on the first.
 */
export const TRANSFER_TTL_MS = 60 * 60_000
const ID = /^[A-Za-z0-9_-]{8,64}$/
export const validTransferId = (id: unknown): id is string => typeof id === 'string' && ID.test(id)
export const partialPath = (path: string, transferId: string) => `${path}.partial-${transferId}`

export type ChunkOutcome =
  | { kind: 'ack'; nextOffset: number }
  | { kind: 'done'; value: unknown }
  | { kind: 'error'; message: string }

export interface ChunkIn { transferId: string; path: string; offset: number; total: number; bytes: Buffer; sha256?: string }
export interface TransfersOpts { ttlMs?: number; now?: () => number }

const sha256File = (file: string) => new Promise<string>((res, rej) => {
  const h = createHash('sha256')
  createReadStream(file).on('data', (d) => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')))
})
const heldBytes = (file: string) => stat(file).then((s) => (s.isFile() ? s.size : 0), () => 0)

export function createTransfers(o: TransfersOpts = {}) {
  const ttl = o.ttlMs ?? TRANSFER_TTL_MS
  const now = o.now ?? Date.now
  const active = new Map<string, { partial: string; touched: number }>()
  const locks = new Map<string, Promise<unknown>>()
  /** One chunk at a time per transfer: a redelivered or late chunk must not interleave with the next. */
  const serial = <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const run = (locks.get(id) ?? Promise.resolve()).then(fn, fn)
    const tail = run.catch(() => {})
    locks.set(id, tail)
    void tail.then(() => { if (locks.get(id) === tail) locks.delete(id) })
    return run
  }
  const drop = async (id: string, partial: string) => { active.delete(id); await rm(partial, { force: true }).catch(() => {}) }

  /** A previous daemon run (or a sender that never came back) left partials for this target: remove the old ones. */
  async function sweepSiblings(path: string) {
    const pre = `${basename(path)}.partial-`
    const dir = dirname(path)
    for (const n of await readdir(dir).catch(() => [] as string[])) {
      if (!n.startsWith(pre) || !ID.test(n.slice(pre.length)) || active.has(n.slice(pre.length))) continue
      const f = join(dir, n)
      const st = await stat(f).catch(() => undefined)
      if (st && now() - st.mtimeMs > ttl) await rm(f, { force: true }).catch(() => {})
    }
  }

  return {
    /** How many bytes of this transfer the daemon holds (0 = none). */
    held: (transferId: string, path: string): Promise<number> => heldBytes(partialPath(path, transferId)),
    /** Delete the partial file (the sender gave up). */
    abort: (transferId: string, path: string): Promise<void> => serial(transferId, () => drop(transferId, partialPath(path, transferId))),
    /** Remove partials idle for longer than the TTL. Returns how many went. */
    async sweep(): Promise<number> {
      let n = 0
      for (const [id, a] of [...active]) {
        if (now() - a.touched <= ttl) continue
        await serial(id, () => drop(id, a.partial)); n++
      }
      return n
    },
    get activeCount() { return active.size },
    /**
     * Apply one chunk. `commit` runs once the whole file is held and verified: it must move `partial` onto the target (the executor
     * snapshots the old file for undo first) and return what to tell the sender. A failure there, or a size/hash mismatch, deletes the partial.
     */
    chunk(c: ChunkIn, commit: (partial: string, sha256: string) => Promise<unknown>): Promise<ChunkOutcome> {
      const partial = partialPath(c.path, c.transferId)
      return serial(c.transferId, async (): Promise<ChunkOutcome> => {
        const fail = async (message: string): Promise<ChunkOutcome> => { await drop(c.transferId, partial); return { kind: 'error', message } }
        const { offset, total, bytes } = c
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(total) || offset < 0 || total < 0) return { kind: 'error', message: 'Bad chunk offset' }
        if (total > MAX_FILE_BYTES) return fail('File exceeds the 100 MiB limit')
        if (bytes.length > TRANSFER_CHUNK_BYTES) return { kind: 'error', message: 'Chunk is larger than 1 MiB' }
        if (offset + bytes.length > total) return fail('Chunk runs past the size the upload declared')
        let held = await heldBytes(partial)
        if (!active.has(c.transferId)) { // first sight of this transfer in this process (new, or resumed after a restart)
          if (held === 0 && offset > 0) return { kind: 'ack', nextOffset: 0 } // nothing here to continue: start over
          if (held === 0) { await mkdir(dirname(c.path), { recursive: true }); await sweepSiblings(c.path) }
        }
        active.set(c.transferId, { partial, touched: now() })
        if (offset > held) return { kind: 'ack', nextOffset: held } // a gap: tell the sender where to resume
        if (held > total) return fail('Received more data than the upload declared')
        const fh = await open(partial, 'a', 0o600)
        try {
          const overlap = Math.min(held, offset + bytes.length) - offset
          if (overlap > 0) { // a resend after a lost ack: it must be exactly what we stored
            const mine = Buffer.alloc(overlap)
            const rd = await open(partial, 'r')
            try { await rd.read(mine, 0, overlap, offset) } finally { await rd.close() }
            if (!mine.equals(bytes.subarray(0, overlap))) { await fh.close(); return fail('A resent chunk differs from what was already received') }
          }
          if (bytes.length > overlap) { await fh.write(bytes, overlap, bytes.length - overlap); held = offset + bytes.length }
        } finally { await fh.close().catch(() => {}) }
        if (held < total) return { kind: 'ack', nextOffset: held }
        // the whole file is here: verify, then move into place
        if (!c.sha256) return fail('The last chunk must carry the file checksum')
        const got = await sha256File(partial)
        if (got !== c.sha256.toLowerCase()) return fail('Checksum mismatch: the file was not saved')
        try {
          const value = await commit(partial, got)
          active.delete(c.transferId)
          return { kind: 'done', value }
        } catch (e) {
          await drop(c.transferId, partial)
          throw e
        }
      })
    },
  }
}
export type Transfers = ReturnType<typeof createTransfers>
