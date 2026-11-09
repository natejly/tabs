import { redact } from '@boathouse/protocol/redact'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

/** Missing file -> {}. A file that exists but won't parse is moved to <file>.corrupt-<ts> (kept for recovery, logged) so the next write can't silently replace it with defaults. */
export function readJsonObject<T extends object>(file: string): Partial<T> {
  if (!existsSync(file)) return {}
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
    throw new Error('not a JSON object')
  } catch (e) {
    const kept = `${file}.corrupt-${Date.now()}`
    try { renameSync(file, kept) } catch { /* unreadable and unmovable: leave it */ }
    console.error(`[desktop] ${file} is unreadable (${redact((e as Error).message)}); kept as ${kept}`)
    return {}
  }
}

/** Temp file + rename, so a crash mid-write never leaves a truncated file. Mode is forced (rename alone keeps the temp's). */
export function writeFileAtomic(file: string, data: string | Uint8Array, mode = 0o600): void {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, data, { mode })
  chmodSync(tmp, mode)
  renameSync(tmp, file)
}
