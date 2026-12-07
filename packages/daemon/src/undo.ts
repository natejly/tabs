import { createHash, randomUUID } from 'node:crypto'
import { type Stats, chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeAtomic } from './state.js'

export const UNDO_MAX_FILE = 50 * 1024 * 1024
export const UNDO_MAX_ENTRIES = 200
export const UNDO_MAX_BYTES = 500 * 1024 * 1024
export const UNDO_MAX_AGE_MS = 7 * 24 * 3600_000
const ID = /^[0-9a-f-]{36}$/
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

interface Meta { path: string; existed: boolean; mode: number; mtimeMs: number; size: number; afterSha: string; createdAt: number }
export interface UndoLimits { maxEntries?: number; maxBytes?: number; maxAgeMs?: number; maxFile?: number }

/** Before-images of files the daemon overwrites, in `<root>/<id>/{meta.json,data}`. Callers pass paths already resolved and deny-checked. */
export function createUndo(root: string, lim: UndoLimits = {}, now: () => number = Date.now) {
  const { maxEntries = UNDO_MAX_ENTRIES, maxBytes = UNDO_MAX_BYTES, maxAgeMs = UNDO_MAX_AGE_MS, maxFile = UNDO_MAX_FILE } = lim
  const pending = new Set<string>()
  const dir = (id: string) => join(root, id)
  const meta = (id: string): Meta | undefined => { try { return JSON.parse(readFileSync(join(dir(id), 'meta.json'), 'utf8')) } catch { return undefined } }
  const priv = () => { mkdirSync(root, { recursive: true, mode: 0o700 }); chmodSync(root, 0o700) }

  function prune() {
    if (!existsSync(root)) return
    const rows: { id: string; m: Meta }[] = []
    for (const id of readdirSync(root)) {
      if (!ID.test(id) || pending.has(id)) continue
      const m = meta(id)
      if (m) rows.push({ id, m }); else rmSync(dir(id), { recursive: true, force: true }) // crashed mid-write
    }
    rows.sort((a, b) => a.m.createdAt - b.m.createdAt)
    let bytes = rows.reduce((n, r) => n + r.m.size, 0)
    while (rows.length && (rows.length > maxEntries || bytes > maxBytes || now() - rows[0]!.m.createdAt > maxAgeMs)) {
      const r = rows.shift()!
      bytes -= r.m.size
      rmSync(dir(r.id), { recursive: true, force: true })
    }
  }

  return {
    prune,
    /** Save the file's current state. `commit` after a successful write, `discard` after a failed one. */
    begin(path: string): { id?: string; note?: string; commit(content: Buffer | { sha256: string }): void; discard(): void } {
      const none = { commit() {}, discard() {} }
      let st: Stats | undefined
      try { st = lstatSync(path) } catch { /* new file */ }
      if (st && !st.isFile()) return { ...none, note: 'no undo: not a regular file' }
      if (st && st.size > maxFile) return { ...none, note: 'no undo: file too large' }
      prune()
      priv()
      const id = randomUUID()
      pending.add(id)
      mkdirSync(dir(id), { mode: 0o700 })
      try { if (st) writeFileSync(join(dir(id), 'data'), readFileSync(path), { mode: 0o600 }) } catch { rmSync(dir(id), { recursive: true, force: true }); pending.delete(id); return { ...none, note: 'no undo: could not save the old file' } }
      return {
        id,
        commit(content) {
          const m: Meta = { path, existed: !!st, mode: st ? st.mode & 0o7777 : 0o644, mtimeMs: st?.mtimeMs ?? 0, size: st?.size ?? 0, afterSha: Buffer.isBuffer(content) ? sha(content) : content.sha256, createdAt: now() }
          writeFileSync(join(dir(id), 'meta.json'), JSON.stringify(m), { mode: 0o600 })
          pending.delete(id)
        },
        discard() { pending.delete(id); rmSync(dir(id), { recursive: true, force: true }) },
      }
    },
    /** `resolve` is the executor's confinement + deny check: it must throw for a path a write would refuse. Returns a plain message. */
    async restore(id: string, resolve: (p: string) => Promise<string>): Promise<string> {
      const m = ID.test(id) ? meta(id) : undefined
      if (!m) return 'Nothing to restore: it was already undone, or the saved copy expired.'
      const path = await resolve(m.path)
      if (path !== m.path) throw new Error('The file now resolves somewhere else; not restoring it')
      let cur: Buffer | undefined
      try { cur = lstatSync(path).isFile() ? readFileSync(path) : undefined } catch { /* gone */ }
      if (!cur || sha(cur) !== m.afterSha) return 'Not restored: the file has changed since that write, and undoing would overwrite newer work.'
      if (m.existed) {
        writeAtomic(path, readFileSync(join(dir(id), 'data')), m.mode)
        chmodSync(path, m.mode)
        utimesSync(path, m.mtimeMs / 1000, m.mtimeMs / 1000)
      } else unlinkSync(path)
      rmSync(dir(id), { recursive: true, force: true })
      return m.existed ? `Restored the previous version of ${path}` : `Removed ${path}, which did not exist before that write`
    },
  }
}
