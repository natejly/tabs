import fs from 'node:fs'
import path from 'node:path'
import type { DB } from '../../db.js'
import { freeBytes } from '../../uploads/blobs.js'

/** The reclaim hint shows from this much free space inside the file (T3's 1 GiB). */
export const RECLAIM_SUGGEST = 1024 ** 3

export interface DbStorage { path: string; bytes: number; walBytes: number; pageSize: number; pages: number; freePages: number; reclaimableBytes: number; suggested: boolean; freeDiskBytes: number }

const size = (f: string): number => { try { return fs.statSync(f).size } catch { return 0 } }

/** How big the database file is and how much of it is empty pages that VACUUM would give back. */
export function dbStorage(db: DB, dataRoot: string): DbStorage {
  const file = path.join(dataRoot, 'server.db')
  const pageSize = db.pragma('page_size', { simple: true }) as number
  const pages = db.pragma('page_count', { simple: true }) as number
  const freePages = db.pragma('freelist_count', { simple: true }) as number
  const reclaimableBytes = freePages * pageSize
  const free = freeBytes(dataRoot)
  return { path: file, bytes: size(file), walBytes: size(`${file}-wal`), pageSize, pages, freePages, reclaimableBytes, suggested: reclaimableBytes >= RECLAIM_SUGGEST, freeDiskBytes: Number.isFinite(free) ? free : -1 }
}

/** VACUUM needs about the database's size free on disk (it writes a copy). Never starts without it. */
export function reclaim(db: DB, dataRoot: string, opts: { dryRun?: boolean } = {}): { before: DbStorage; after?: DbStorage; reclaimedBytes: number } {
  const before = dbStorage(db, dataRoot)
  if (opts.dryRun || before.freePages === 0) return { before, reclaimedBytes: 0 }
  if (before.freeDiskBytes >= 0 && before.freeDiskBytes < before.bytes + 64 * 1024 * 1024) throw new Error(`Not enough free disk space to compact the database (${Math.ceil(before.bytes / 1048576)} MB needed, ${Math.floor(before.freeDiskBytes / 1048576)} MB free).`)
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.exec('VACUUM')
  db.pragma('wal_checkpoint(TRUNCATE)')
  const after = dbStorage(db, dataRoot)
  return { before, after, reclaimedBytes: Math.max(0, before.bytes + before.walBytes - after.bytes - after.walBytes) }
}
