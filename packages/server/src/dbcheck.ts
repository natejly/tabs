import Database from 'better-sqlite3'

/** Reads every page of one database file: what is wrong with it, or '' when nothing is. Takes seconds per GB, so once the server answers it runs on a worker (`damageIn` in db.ts). Throws on a file SQLite cannot read. */
export function checkDb(file: string): string {
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    // The same check as a restore (`stageCopy` in db.ts): quick_check would pass a copy whose indexes no longer match their tables, which a restore refuses.
    const found = db.pragma('integrity_check(1)', { simple: true }) as string
    if (found !== 'ok') return found
    return db.prepare("SELECT 1 FROM sqlite_master WHERE name='settings'").get() ? '' : 'the database is empty' // an empty file passes the check
  } finally { db.close() }
}
