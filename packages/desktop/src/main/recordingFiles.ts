import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { REC_MAX_BYTES, recExt } from '../shared/recording'
import { disk, MIN_FREE } from './saveStream'

/** Tab recordings on disk: each piece is added as the encoder makes it, so a long one is never held in memory; the file gets its name when it is finished. */
export function recordingFiles(dirOf: () => string, recording: (guest: number) => boolean) {
  const open = new Map<number, { part: string; file: string; bytes: number }>()
  return {
    /** False when the piece was not written (nearly full disk, over the size, not a tab being recorded): the recorder stops and keeps what there is. */
    write(guest: number, bytes: Uint8Array, ext: unknown): boolean {
      let r = open.get(guest)
      if (!r) {
        const e = recExt(ext)
        if (!e || !recording(guest)) return false
        const dir = dirOf(), file = join(dir, `recording-${new Date().toISOString().replace(/[:.]/g, '-')}-${guest}.${e}`)
        mkdirSync(dir, { recursive: true })
        open.set(guest, r = { part: `${file}.part`, file, bytes: 0 })
      }
      if (r.bytes + bytes.length > REC_MAX_BYTES || disk.free(dirOf()) < MIN_FREE) return false
      const was = r.bytes
      try { appendFileSync(r.part, bytes, { mode: 0o600 }) } catch (e) { if (!was) { rmSync(r.part, { force: true }); open.delete(guest) } throw e }
      r.bytes += bytes.length
      return true
    },
    /** The finished file's path, or null when nothing was recorded. Recordings older than `days` go first. */
    finish(guest: number, days: number): string | null {
      const r = open.get(guest), dir = dirOf()
      open.delete(guest)
      const live = new Set([...open.values()].map((x) => x.part))
      try {
        for (const f of readdirSync(dir)) {
          const p = join(dir, f)
          try { if (/\.(mp4|webm)(\.part)?$/.test(f) && !live.has(p) && p !== r?.part && Date.now() - statSync(p).mtimeMs > days * 864e5) rmSync(p) } catch { /* gone already */ }
        }
      } catch { return null } // no folder: nothing was written
      if (!r?.bytes) return null
      try { renameSync(r.part, r.file); return r.file } catch { return null }
    },
  }
}
