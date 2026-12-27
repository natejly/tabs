import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { LOCK_FILE, LOCK_NOTE, lockHolder, type LockHolder } from '@boathouse/protocol/datalock'
import { log } from './log.js'
import { errMsg } from './util.js'

/** Longer than a server takes to stop (plugins get 3 s): `tsx watch`, the desktop app and the background service start the next one while the last is still closing. */
const WAIT_MS = 5000

export interface DataLock { /** Another server has the folder: this one must not open it. */ inUse?: { by?: LockHolder }; release(): void }

const held = new Set<Database.Database>() // a collected Database closes its file, which would free the lock. Two for a moment: a start that changes folders keeps the old one until the new one is open (datafolder.ts)

/**
 * Takes the data folder for this process, or says who has it. An exclusive transaction kept open on a tiny SQLite file: a lock the system frees when the process ends
 * (crash, kill, power cut), so there is never a stale one to clear and no process number to trust.
 * The lock also goes when any code in this process opens and closes LOCK_FILE (how POSIX locks work), so nothing here may read it: the backup leaves it out.
 */
export async function lockDataRoot(dataRoot: string, port: number, waitMs = WAIT_MS): Promise<DataLock> {
  if (dataRoot === ':memory:') return { release: () => {} }
  const file = path.join(dataRoot, LOCK_FILE), note = path.join(dataRoot, LOCK_NOTE)
  const end = performance.now() + waitMs
  let db: Database.Database | undefined
  for (let told = false, emptied = false; ;) {
    try {
      db ??= new Database(file, { timeout: 0 })
      db.exec('PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE') // nothing is ever written, so no journal file to leave behind either
      break
    } catch (e) {
      const code = (e as { code?: string }).code ?? ''
      if (!code.startsWith('SQLITE_BUSY')) {
        db?.close(); db = undefined
        if (code === 'SQLITE_NOTADB' && !emptied) { emptied = true; try { fs.truncateSync(file); continue } catch { /* below */ } } // a disk fault left junk in it; same file, so a lock another server takes meanwhile still counts
        // This folder cannot be locked (its filesystem, its permissions): start as before rather than keep the owner out.
        log.warn('server', `[server] could not lock the data folder, so a second server could open it too: ${errMsg(e)}`)
        return { release: () => {} }
      }
      if (performance.now() >= end) { db?.close(); return { inUse: { by: lockHolder(dataRoot) }, release: () => {} } }
      if (!told) { told = true; log.info('server', '[server] another server is using this data folder; waiting for it to stop') }
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 100)) // uneven, so two that wait do not keep bumping into each other
    }
  }
  held.add(db)
  try { fs.writeFileSync(note, JSON.stringify({ pid: process.pid, port } satisfies LockHolder), { mode: 0o600 }) } catch { /* only for messages */ }
  return {
    release: () => {
      if (!held.delete(db)) return
      fs.rmSync(note, { force: true })
      db.close()
    },
  }
}

export const inUseText = (dataRoot: string, by?: LockHolder): string =>
  `Another Tabs server${by ? ` (process ${by.pid}${by.port ? `, port ${by.port}` : ''})` : ''} is already using ${dataRoot}, so this one did not start. Quit it (the Tabs app, its background service, or an earlier pnpm dev), or give this one its own PORT and BOATHOUSE_DATA_ROOT.`
