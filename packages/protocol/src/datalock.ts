import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// One server per data folder. The server takes the lock (packages/server/src/datalock.ts); the desktop app reads who has it.

/** Held for as long as a server runs. The file staying behind means nothing: the system frees the lock when its process ends, however it ends. */
export const LOCK_FILE = 'server.lock'
/** Which process has it. Only for messages and for waiting: after a crash it names a process that is gone, or an unrelated one that got the same number. */
export const LOCK_NOTE = 'server.lock.json'
/** Exit code of a server that found the folder in use (EX_TEMPFAIL: try again later). */
export const IN_USE_EXIT = 75

export interface LockHolder { pid: number; port: number }

export function lockHolder(dataRoot: string): LockHolder | undefined {
  try {
    const { pid, port } = JSON.parse(readFileSync(join(dataRoot, LOCK_NOTE), 'utf8')) as Partial<LockHolder>
    return Number.isInteger(pid) && pid! > 0 ? { pid: pid!, port: Number(port) || 0 } : undefined
  } catch { return undefined }
}
