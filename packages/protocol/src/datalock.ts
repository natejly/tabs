import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataRootId } from './dataroot.js'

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

const realPath = (root: string): string => realpathSync.native(root)
/** Written by the server that has the lock. `id`: the data-root id it answers with (it may know the folder by another path, a symlink). `path`: the folder the note is in. */
export const writeLockNote = (dataRoot: string, port: number): void =>
  writeFileSync(join(dataRoot, LOCK_NOTE), JSON.stringify({ pid: process.pid, port, id: dataRootId(dataRoot), path: realPath(dataRoot) }), { mode: 0o600 })

export interface ServerAt { port: number; id: string }
/**
 * Where the server of this folder listens (a login service has no PORT) and the id it answers with. A hint for programs on this computer: who answers there still proves itself.
 * A copy of the folder carries the note along, and there it is about the original's server: not trusted.
 */
export function serverAt(dataRoot: string): ServerAt | undefined {
  try {
    const { port, id, path } = JSON.parse(readFileSync(join(dataRoot, LOCK_NOTE), 'utf8')) as Partial<ServerAt> & { path?: unknown }
    return Number.isInteger(port) && port! > 0 && port! < 65536 && typeof id === 'string' && path === realPath(dataRoot) ? { port: port!, id } : undefined
  } catch { return undefined }
}
