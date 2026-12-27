import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'

/** Only these are ever handed to the OS handler: shell.openPath would run an executable, so the extension is checked here, never trusted from the renderer. */
const EXT = new Set(['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'rtf', 'odt', 'ods', 'odp'])
export const MAX_BYTES = 100 * 1024 * 1024
const DEBOUNCE_MS = 800
const POLL_MS = 1500
const STALE_MS = 24 * 3_600_000

export interface OfficeIo {
  tmp: string
  mkdir(dir: string): void
  write(file: string, data: Buffer): void
  read(file: string): Buffer
  stat(file: string): { mtimeMs: number; size: number } | undefined
  rm(dir: string): void
  /** Subfolders of the root with their mtime, for the stale sweep. */
  list(root: string): { dir: string; mtimeMs: number }[]
  openPath(file: string): Promise<string>
  now(): number
  /** Repeat `fn` every `ms`; returns the stop function. */
  every(fn: () => void, ms: number): () => void
  notify(ev: { id: string; size: number }): void
}

/** A file name safe to write: base name only, no control or separator characters, a docx/xlsx/pptx extension. */
export function officeName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const base = (raw.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^\.+/, '').trim().slice(0, 120)
  const ext = base.split('.').pop()?.toLowerCase()
  return base.includes('.') && ext && EXT.has(ext) ? base : undefined
}

const sha = (b: Buffer) => createHash('sha1').update(b).digest('hex')

/** Copies of Office files opened in the OS default app. The renderer addresses a copy only by the id issued here. */
export function officeExternal(io: OfficeIo) {
  const root = path.join(io.tmp, 'boathouse-office')
  interface Copy { dir: string; file: string; hash: string; sig: string; stop(): void; pending?: { sig: string; at: number } }
  const copies = new Map<string, Copy>()
  const sigOf = (file: string) => { const s = io.stat(file); return s ? `${s.mtimeMs}:${s.size}` : '' }

  const check = (id: string) => {
    const c = copies.get(id)
    if (!c) return
    const sig = sigOf(c.file)
    if (!sig || sig === c.sig) { c.pending = undefined; return }
    if (c.pending?.sig !== sig) { c.pending = { sig, at: io.now() }; return } // still changing: look again once it is quiet
    if (io.now() - c.pending.at < DEBOUNCE_MS) return
    c.pending = undefined
    let data: Buffer
    try { data = io.read(c.file) } catch { return }
    c.sig = sig
    const h = sha(data)
    if (h === c.hash) return // touched, not changed
    c.hash = h
    io.notify({ id, size: data.length })
  }

  return {
    sweep(): void {
      for (const d of io.list(root)) if (io.now() - d.mtimeMs > STALE_MS) io.rm(d.dir)
    },
    async open(rawName: unknown, data: unknown): Promise<{ id: string } | { error: string }> {
      const name = officeName(rawName)
      if (!name) return { error: 'Only Word, Excel and PowerPoint files can be opened this way' }
      if (!(data instanceof Uint8Array) || data.length === 0) return { error: 'That file is empty' }
      if (data.length > MAX_BYTES) return { error: `That file is over ${MAX_BYTES / 1_048_576} MB, too large to open and watch from here. Save it with Save as, then open it.` }
      const id = randomBytes(12).toString('hex')
      const dir = path.join(root, id)
      const file = path.join(dir, name)
      const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      io.mkdir(dir)
      io.write(file, buf)
      const err = await io.openPath(file)
      if (err) { io.rm(dir); return { error: err } }
      const c: Copy = { dir, file, hash: sha(buf), sig: sigOf(file), stop: () => {} }
      c.stop = io.every(() => check(id), POLL_MS)
      copies.set(id, c)
      return { id }
    },
    read(id: unknown): Uint8Array | undefined {
      const c = typeof id === 'string' ? copies.get(id) : undefined
      if (!c) return undefined
      const s = io.stat(c.file)
      if (!s || s.size > MAX_BYTES) return undefined
      return new Uint8Array(io.read(c.file))
    },
    close(id: unknown): void {
      if (typeof id !== 'string') return
      const c = copies.get(id)
      if (!c) return
      c.stop(); copies.delete(id); io.rm(c.dir)
    },
    closeAll(): void { for (const c of [...copies.values()]) { c.stop(); io.rm(c.dir) }; copies.clear() },
    check,
  }
}
