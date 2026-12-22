import path from 'node:path'

/** The file crosses from the renderer in one message, whole in memory: 2 GiB is what that can carry, not a policy. */
export const MAX_DELIVERED_BYTES = 2 * 1024 ** 3

/** A file name that is safe to offer in a dialog or create on disk: no path parts, no control characters. */
export const safeName = (name: unknown): string =>
  (String(name ?? '').split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/^\.+/, '').trim().slice(0, 200) || 'file'
const safeKey = (key: unknown): string => String(key ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'x'

export interface DeliveredIo {
  /** Native Save dialog: the path the owner picked, or undefined when cancelled. */
  pickSavePath(defaultName: string): Promise<string | undefined>
  write(file: string, data: Buffer): Promise<void>
  exists(file: string): boolean
  reveal(file: string): void
  /** The app's own folder for copies written only so they can be shown in Finder. */
  scratchDir(): string
}

/**
 * Save as / Reveal for delivered files. The renderer never names a path: the owner picks one in the native dialog, and
 * Reveal only shows a copy this module saved or wrote under its own scratch folder.
 */
export function createDelivered(io: DeliveredIo) {
  const saved = new Map<string, string>()
  const bytes = (data: unknown): Buffer => {
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) throw new Error('No file data')
    const b = data instanceof ArrayBuffer ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    if (b.length > MAX_DELIVERED_BYTES) throw new Error('That file is too large to save from here')
    return b
  }
  return {
    async save(key: unknown, name: unknown, data: unknown): Promise<boolean> {
      const b = bytes(data)
      const to = await io.pickSavePath(safeName(name))
      if (!to) return false
      await io.write(to, b)
      saved.set(safeKey(key), to)
      return true
    },
    /** A copy written for a native drag out; the path is only ever looked up by key, never named by the renderer. */
    async stage(key: unknown, name: unknown, data: unknown): Promise<boolean> {
      const k = safeKey(key)
      const to = path.join(io.scratchDir(), k, safeName(name))
      await io.write(to, bytes(data))
      saved.set(k, to)
      return true
    },
    staged(key: unknown): string | undefined { const f = saved.get(safeKey(key)); return f && io.exists(f) ? f : undefined },
    async reveal(key: unknown, name: unknown, data?: unknown): Promise<boolean> {
      const k = safeKey(key)
      const had = saved.get(k)
      if (had && io.exists(had)) return (io.reveal(had), true)
      if (data === undefined || data === null) return false
      const to = path.join(io.scratchDir(), k, safeName(name))
      await io.write(to, bytes(data))
      saved.set(k, to)
      io.reveal(to)
      return true
    },
  }
}
