import Database from 'better-sqlite3'
import { parentPort, workerData } from 'node:worker_threads'

// Reads every page of one database file (`damageIn` in db.ts) and answers what is wrong with it, or '' when nothing is.
// The same check as a restore (`stageCopy` there): quick_check would pass a copy whose indexes no longer match their tables, which a restore refuses.
const check = (file: string): string => {
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    const found = db.pragma('integrity_check(1)', { simple: true }) as string
    if (found !== 'ok') return found
    return db.prepare("SELECT 1 FROM sqlite_master WHERE name='settings'").get() ? '' : 'the database is empty' // an empty file passes the check
  } finally { db.close() }
}
try { parentPort!.postMessage({ ok: check((workerData as { file: string }).file) }) } catch (e) {
  const { code, message } = e as Error & { code?: string }
  parentPort!.postMessage(/^SQLITE_(CORRUPT|NOTADB)/.test(code ?? '') ? { ok: message } : { err: { code: 'corrupt', message } })
}
