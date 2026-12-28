import Database from 'better-sqlite3'
import { trackIo } from './iometer.js'
import fs from 'node:fs'
import path from 'node:path'
import { damagedDbs, dbCopies, madeAt, writtenAt } from '@tabs/protocol/dataroot'
import { buildInfo } from './buildInfo.js'
import { checkDb } from './dbcheck.js'
import { errMsg } from './util.js'
import { log } from './log.js'
import { freeBytes } from './uploads/blobs.js'
import { soloWorker } from './uploads/extract.js'
import { DISK_BACKUP_MIN_FREE, ON_DEMAND_TIMEOUT_MS } from './uploads/limits.js'

export type DB = Database.Database

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, id);
CREATE TABLE IF NOT EXISTS entries(
  entry_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, session_id TEXT NOT NULL,
  seq INTEGER NOT NULL, updated_seq INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS entries_seq ON entries(agent_id, seq);
CREATE INDEX IF NOT EXISTS entries_upd ON entries(updated_seq);
CREATE TABLE IF NOT EXISTS credentials(machine_id TEXT PRIMARY KEY, hash TEXT NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
// agents, routines, tasks, machines, approvals: JSON docs via Coll.
export const COLLS = ['agents', 'routines', 'tasks', 'machines', 'approvals', 'skills', 'suggestions']

/** SQLite says the file itself is damaged. */
export const corrupt = (e: unknown): boolean => /^SQLITE_(CORRUPT|NOTADB)/.test((e as { code?: string })?.code ?? '')
const hasBytes = (file: string): boolean => fs.existsSync(file) && fs.statSync(file).size > 0
const diskFull = (e: unknown) => ['ENOSPC', 'EDQUOT', 'SQLITE_FULL'].includes((e as { code?: string })?.code ?? '')

/** What openDb did after damage: when, which copy (its name and age), and where the damaged file is (absent when there was none to keep). */
export interface DbRestore { at: number; backup: string; backupAt: number; kept?: string }
const RESTORE_KEY = 'dbRestore'
/** The last restore nobody has confirmed yet. Stays across restarts until clearRestore. */
export const lastRestore = (db: DB): DbRestore | undefined => { const v = kvGet(db, RESTORE_KEY); return v ? (JSON.parse(v) as DbRestore) : undefined }
export const clearRestore = (db: DB): void => { db.prepare('DELETE FROM settings WHERE key=?').run(RESTORE_KEY) }

const MARK_KEY = 'updatedSeqMark', SKIPPED_KEY = 'updatedSeqSkipped'
/**
 * For a database that is older than what clients have seen: they may hold updatedSeq values from data that is not in it. Jumps the counter far past all of them (`seen`: the newest one known from
 * elsewhere), so none of their cursors sit ahead of the server, and records the range it skipped, so a client whose cursor is in there is told to load everything again (Transcript.replay).
 */
export function skipAhead(db: DB, seen = 0): void {
  const from = (db.prepare('SELECT MAX(updated_seq) AS m FROM entries').get() as { m: number | null }).m ?? 0
  const to = Math.max(from, Number(kvGet(db, MARK_KEY)) || 0, seen) + 1_000_000
  kvSet(db, MARK_KEY, String(to))
  kvSet(db, SKIPPED_KEY, JSON.stringify([...skippedSeqs(db), [from, to]].slice(-50)))
}
/** Every range skipAhead passed over, as [last value in use, last value skipped]. */
export const skippedSeqs = (db: DB): [number, number][] => JSON.parse(kvGet(db, SKIPPED_KEY) ?? '[]') as [number, number][]
/** The newest updatedSeq a client of this database may hold. */
export const seqMark = (db: DB): number => Number(kvGet(db, MARK_KEY)) || 0

/**
 * Copies one backup to `part` and checks the copy; false = unusable, try an older one. Throws only on a full disk.
 * The record and the cursor jump are written here, before the copy gets its real name, so a restore cut short never opens without them.
 */
function stageCopy(from: string, part: string, r: DbRestore): boolean {
  const drop = () => { for (const x of ['', '-journal', '-wal', '-shm']) fs.rmSync(part + x, { force: true }) } // a journal left by a killed attempt would be replayed into this copy
  drop()
  let size = 0
  try {
    size = fs.statSync(from).size
    if (freeBytes(path.dirname(part)) < size) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    fs.copyFileSync(from, part)
    fs.chmodSync(part, 0o600) // a read-only backup must not become a read-only database
    const db = new Database(part)
    let ok: boolean
    try {
      db.pragma('locking_mode = EXCLUSIVE') // no -shm file
      db.pragma('journal_mode = DELETE') // the copy is one complete file when it is renamed
      ok = db.pragma('integrity_check', { simple: true }) === 'ok' && !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='settings'").get() // an empty file passes integrity_check
      if (ok) db.transaction(() => {
        kvSet(db, RESTORE_KEY, JSON.stringify(r))
        skipAhead(db)
      })()
    } finally { db.close() }
    if (!ok) return drop(), false
    const fd = fs.openSync(part, 'r+')
    try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    return true
  } catch (e) {
    drop()
    if (diskFull(e)) throw new Error(`Tabs did not start: its database ${r.kept ? 'is damaged' : 'file is missing'}, and there is not enough free disk space to restore a copy of it (${Math.ceil(size / 1048576)} MB needed, ${Math.floor(freeBytes(path.dirname(part)) / 1048576)} MB free). Nothing was changed. Free some space and start Tabs again.`, { cause: e })
    return false
  }
}

/**
 * Puts the newest usable copy in place of a damaged or missing server.db, or throws the message the owner reads. The damaged file (plus -wal/-shm)
 * is moved aside to server.db.corrupt-<ts>, never deleted. Every step can be cut short: the next start finds server.db.corrupt-* and does it again.
 */
function restoreFromBackup(dataRoot: string, cause?: unknown): void {
  const file = path.join(dataRoot, 'server.db'), part = `${file}.restoring`, aside = `${file}.corrupt-${stamp()}`
  const copies = newestFirst(path.join(dataRoot, 'backups'), dbCopies(dataRoot))
  // No file here: the last damaged one is why only if no database lived after it (a later copy or -wal). Otherwise that incident is over, and this is a new one.
  const old = damagedDbs(dataRoot).map((n) => path.join(dataRoot, n)).at(-1)
  const lived = Math.max(writtenAt(`${file}-wal`), ...copies.map(({ f }) => madeAt(f)))
  const kept = hasBytes(file) ? aside : old && madeAt(old) >= lived ? old : undefined
  const used = copies.find(({ f, n, m }) => stageCopy(f, part, { at: Date.now(), backup: n, backupAt: m, ...(kept ? { kept } : {}) }))
  if (hasBytes(file)) fs.renameSync(file, aside)
  // Before the copy gets its name: SQLite would replay a leftover -wal into it.
  for (const x of ['-wal', '-shm']) if (fs.existsSync(file + x)) fs.renameSync(file + x, kept && !fs.existsSync(kept + x) ? kept + x : aside + x)
  if (!used) {
    const why = kept ? `its database is damaged and there is no usable copy to restore. The damaged file is kept at ${kept}.` : `its database file is missing and no copy in ${path.join(dataRoot, 'backups')} can be used.`
    throw new Error(`Tabs did not start: ${why} If you have a good copy, save it as ${file} and start Tabs again. To start fresh and empty instead, move every server.db.corrupt-* file and the backups folder out of ${dataRoot}, then start Tabs again.`, { cause })
  }
  fs.renameSync(part, file)
  log.error('db', `[db] server.db was ${kept ? 'damaged' : 'missing'}${cause ? ` (${errMsg(cause)})` : ''}. Restored from backups/${used.n}; changes since that backup are lost.${kept ? ` The damaged file is kept at ${kept}.` : ''}`)
}

/** For a server nobody is watching: stop, where the desktop app starts empty or puts a copy in place by itself. Both off by default. */
export interface OpenRules {
  /** A folder without a database is a mistake (a wrong folder, a disk that is not mounted), never a first run. */
  required?: boolean
  /** A damaged database ends the start with every file as it was. The copy from before a new version changes the data counts too: it is checked in full (`refuseDamaged` leaves out whether indexes match their tables), and what is wrong with it is wrong with the database. */
  stopOnDamage?: boolean
}
const putBack = (dataRoot: string): string => {
  const n = newestFirst(path.join(dataRoot, 'backups'), dbCopies(dataRoot))[0]?.n
  return n ? `The newest copy is ${path.join(dataRoot, 'backups', n)}. To use it, move every file whose name starts with server.db out of ${dataRoot}, save the copy as ${path.join(dataRoot, 'server.db')}, and start Tabs again.` : `If you have a good copy, save it as ${path.join(dataRoot, 'server.db')} and start Tabs again.`
}
export const damagedError = (dataRoot: string, cause: unknown): Error =>
  new Error(`Tabs did not start: its database is damaged (${typeof cause === 'string' ? cause : errMsg(cause)}), and this server is set to stop instead of putting a copy in place (TABS_DB_CORRUPT=stop). No file was moved or replaced. ${putBack(dataRoot)}`, typeof cause === 'string' ? undefined : { cause })
const missingError = (dataRoot: string, why: string): Error =>
  new Error(`Tabs did not start: there is no database in ${dataRoot}, and this server is set to ${why}. Nothing was changed. Check that this is the right folder and that its disk is mounted. ${putBack(dataRoot)}`)

/** Reads the whole database before anything writes to it. Read-only: a connection that may write folds the -wal into the damaged file when it closes. */
function refuseDamaged(dataRoot: string): void {
  const file = path.join(dataRoot, 'server.db'), wal = `${file}-wal`, hadWal = fs.existsSync(wal)
  let db: DB | undefined
  let damage: Error | undefined
  try {
    db = new Database(file, { readonly: true })
    const found = db.pragma('quick_check(1)', { simple: true }) as string
    if (found !== 'ok') damage = damagedError(dataRoot, found.replace(/^\*\*\* in database \w+ \*\*\*/, '').replace(/\s+/g, ' ').trim())
  } catch (e) {
    if (corrupt(e)) damage = damagedError(dataRoot, e)
    else log.warn('db', '[db] could not check the database before opening it:', { extra: errMsg(e) }) // busy, or a journal only a writer may replay: opening it will tell
  } finally { db?.close() }
  if (!hadWal && !hasBytes(wal)) for (const x of [wal, `${file}-shm`]) fs.rmSync(x, { force: true }) // a read-only connection makes both and leaves them
  if (damage) throw damage
}

/**
 * Opens server.db. A missing (or 0-byte) file is a first run only when nothing in the folder says there was a database before. The first start of a new build keeps a copy, unless the data was just
 * restored from one.
 */
export function openDb(dataRoot: string | ':memory:', extra: { colls: string[]; schema: string[] } = { colls: [], schema: [] }, build = buildId(buildInfo()), rules: OpenRules = {}): DB {
  if (dataRoot === ':memory:') return openDbOnce(dataRoot, extra)
  const missing = !hasBytes(path.join(dataRoot, 'server.db')), lost = missing && (damagedDbs(dataRoot).length > 0 || dbCopies(dataRoot).length > 0)
  if (missing && rules.required) throw missingError(dataRoot, 'never start with an empty one (TABS_REQUIRE_DATA=1)')
  if (lost && rules.stopOnDamage) throw missingError(dataRoot, 'stop instead of putting a copy in place (TABS_DB_CORRUPT=stop)')
  if (lost) restoreFromBackup(dataRoot)
  else if (!missing && rules.stopOnDamage) refuseDamaged(dataRoot)
  let restored = false
  try {
    return openDbOnce(dataRoot, extra, { id: build, copy: !lost, stopOnDamage: rules.stopOnDamage }, (e) => { if (corrupt(e) && !rules.stopOnDamage) { restoreFromBackup(dataRoot, e); restored = true } })
  } catch (e) {
    if (rules.stopOnDamage && corrupt(e)) throw damagedError(dataRoot, e)
    if (!restored) throw e
  }
  return openDbOnce(dataRoot, extra, { id: build, copy: false })
}

function openDbOnce(dataRoot: string | ':memory:', extra: { colls: string[]; schema: string[] }, build: { id?: string; copy?: boolean; stopOnDamage?: boolean } = {}, onFail?: (e: unknown) => void): DB {
  const file = dataRoot === ':memory:' ? undefined : path.join(dataRoot, 'server.db')
  const hadData = !!file && hasBytes(file)
  const db = new Database(file ?? dataRoot)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000') // a second connection (backup, tool, helper) waits for the write lock instead of throwing SQLITE_BUSY
    if (file && hadData && build.id && build.copy) copyForBuild(db, dataRoot, build.id, build.stopOnDamage)
    db.exec(SCHEMA)
    for (const t of [...COLLS, ...extra.colls]) db.exec(`CREATE TABLE IF NOT EXISTS ${t}(id TEXT PRIMARY KEY, agent_id TEXT, data TEXT NOT NULL)`)
    for (const s of extra.schema) db.exec(s)
    migrate(db, hadData ? file : undefined, MIGRATIONS, build.stopOnDamage)
    if (build.id) addBuild(db, build.id)
  } catch (e) {
    // onFail first: closing a database that is still in its place deletes its -wal, which belongs with the damaged file it moves aside.
    try { onFail?.(e) } finally { db.close() }
    throw e
  }
  return db
}

// Index i is schema version i+1. Append only; never edit a shipped entry. 1 = baseline (SCHEMA + collections above).
// 2 = chat BM25: entries_fts rowid = entries.rowid (delete by rowid is O(1); an UNINDEXED entry_id would scan), kept in sync by triggers, text rows only.
const TXT = "kind IN ('user_message','assistant_text')", T = "coalesce(json_extract(new.data,'$.body.text'),'')", NS = "coalesce(json_extract(new.data,'$.body.streaming'),0)=0"
export const MIGRATIONS: ((db: DB) => void)[] = [() => {}, (db) => {
  db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(text, tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS entries_fts_ai AFTER INSERT ON entries WHEN new.${TXT} AND ${NS} BEGIN INSERT INTO entries_fts(rowid,text) VALUES(new.rowid, ${T}); END;
CREATE TRIGGER IF NOT EXISTS entries_fts_au AFTER UPDATE OF data ON entries WHEN new.${TXT} AND (json_extract(old.data,'$.body.text') IS NOT json_extract(new.data,'$.body.text') OR json_extract(old.data,'$.body.streaming') IS NOT json_extract(new.data,'$.body.streaming')) BEGIN
  DELETE FROM entries_fts WHERE rowid=old.rowid; INSERT INTO entries_fts(rowid,text) SELECT new.rowid, ${T} WHERE ${NS}; END;
CREATE TRIGGER IF NOT EXISTS entries_fts_ad AFTER DELETE ON entries WHEN old.${TXT} BEGIN DELETE FROM entries_fts WHERE rowid=old.rowid; END;
INSERT INTO entries_fts(rowid,text) SELECT rowid, coalesce(json_extract(data,'$.body.text'),'') FROM entries WHERE ${TXT};`)
}, (db) => {
  // 3 = durable approvals: what a pending owner-turn card needs to survive a restart. state: pending -> approved (answered after a restart, replay not run yet) -> consumed (the tool was handed out once) -> closed.
  db.exec(`CREATE TABLE IF NOT EXISTS approval_resume(
  approval_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, agent_id TEXT NOT NULL, session TEXT NOT NULL, tool_use_id TEXT NOT NULL, tool_name TEXT NOT NULL,
  surface TEXT NOT NULL, digest TEXT NOT NULL, source TEXT NOT NULL, forced INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, state TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS approval_resume_state ON approval_resume(state);`)
}, (db) => {
  // 4 = the main Bot's stock name moves from Boathouse to Tabby. Only the exact old default: a name the owner chose stays. Re-running changes nothing.
  db.exec(`UPDATE agents SET data = json_set(data, '$.name', 'Tabby') WHERE json_extract(data, '$.isMain') = 1 AND json_extract(data, '$.name') = 'Boathouse'`)
}]

/** Runs pending migrations, each in its own transaction with the version bump. `file` = existing data to snapshot first; `check`: a snapshot with damage in it ends the start. */
export function migrate(db: DB, file?: string, migrations = MIGRATIONS, check = false): void {
  const cur = db.pragma('user_version', { simple: true }) as number
  if (cur > migrations.length) throw new Error(`database schema v${cur} is newer than this app supports (v${migrations.length}); update the app`)
  if (cur === migrations.length) return
  const root = file && path.dirname(file), of = migrations.length - cur
  if (root) {
    // VACUUM INTO writes a full copy: say so plainly instead of dying inside SQLite on a full disk (which would loop the desktop's restarts).
    const need = fs.statSync(file).size, free = freeBytes(root)
    if (free < need) throw new Error(`Not enough free disk space to back up the database before upgrading it (${Math.ceil(need / 1048576)} MB needed, ${Math.floor(free / 1048576)} MB free). Free some space and start Tabs again.`)
  }
  try {
    if (root) {
      showProgress(root, { step: 1, of })
      backupDb(db, root, `pre-v${migrations.length}`, check)
    }
    for (let v = cur; v < migrations.length; v++) {
      if (root) showProgress(root, { step: v - cur + 1, of })
      db.transaction(() => {
        migrations[v]!(db)
        db.pragma(`user_version = ${v + 1}`)
      })()
    }
  } finally { if (root) showProgress(root) }
}

/** The desktop splash reads this file ("Finishing update · step n of m"), and while it is there the app and install-local wait longer for the server. Best effort; without `p` it is removed. */
function showProgress(dataRoot: string, p?: { step: number; of: number }): void {
  const f = path.join(dataRoot, 'upgrade-progress.json')
  try { if (p) fs.writeFileSync(f, JSON.stringify(p)); else fs.rmSync(f, { force: true }) } catch { /* cosmetic */ }
}

/** Names a build in a copy's file name. Undefined for a run from source: it has no commit, and `tsx watch` starts it at every save. */
const buildId = (b: { version: string; commit: string }): string | undefined => (b.commit === 'unknown' ? undefined : `${b.version}-${b.commit.slice(0, 9)}`.replace(/[^\w.+-]/g, '_'))
const BUILDS_KEY = 'builds'
/** The builds that have run on this database, the last one at the end. Kept in it, so the list goes back together with the data. */
const builds = (db: DB): string[] => JSON.parse(kvGet(db, BUILDS_KEY) ?? '[]') as string[]
function addBuild(db: DB, id: string): void {
  try {
    const ran = builds(db)
    if (ran.at(-1) !== id) kvSet(db, BUILDS_KEY, JSON.stringify([...ran.filter((x) => x !== id), id].slice(-50)))
  } catch (e) { log.error('backup', '[backup] could not save which version ran:', { extra: errMsg(e) }) } // a full disk must not keep Tabs from starting
}

/**
 * The first start of a build this database has not seen: keeps a copy from before that build changes anything, because plugin migrations rewrite data without one. One try per build, also when an older
 * build ran in between. Never a reason not to start, except damage with `stopOnDamage`: when there is no room, or the copy fails, the log says so and the start goes on. None here when a schema step is due: `migrate` makes its own.
 */
function copyForBuild(db: DB, dataRoot: string, id: string, stopOnDamage = false): void {
  try {
    if (db.pragma('user_version', { simple: true }) !== MIGRATIONS.length) return
    const ran = builds(db), dir = path.join(dataRoot, 'backups')
    if (ran.includes(id)) return
    const need = (db.pragma('page_count', { simple: true }) as number) * (db.pragma('page_size', { simple: true }) as number), free = freeBytes(dataRoot)
    if (free - need < DISK_BACKUP_MIN_FREE) {
      const mb = (n: number) => Math.floor(n / 1048576)
      const newest = newestFirst(dir, dbCopies(dataRoot))[0]?.n
      log.warn('backup', `[backup] not enough free disk space to copy the database before Tabs ${id} changes it, so Tabs starts without that copy: it takes ${Math.ceil(need / 1048576)} MB and ${mb(DISK_BACKUP_MIN_FREE)} MB must stay free, but only ${mb(free)} MB is free. ${newest ? `The newest copy is backups/${newest}.` : 'There is no older copy either.'}`)
    } else {
      showProgress(dataRoot, { step: 1, of: 1 })
      const made = backupDb(db, dataRoot, `pre-build-${ran.at(-1) ?? 'unknown'}-to-${id}`, true)
      log.info('backup', `[backup] first start of Tabs ${id}: the database as it was before is backups/${path.basename(made)}`)
      pruneBackups(dir, 3, preBuild)
    }
  } catch (e) {
    if (stopOnDamage && corrupt(e)) throw e // openDb says it
    log.error('backup', `[backup] could not copy the database before Tabs ${id} changes it, so Tabs starts without that copy:`, { extra: errMsg(e) })
  } finally { showProgress(dataRoot) }
  addBuild(db, id) // now, not once it has started: a build that cannot start is tried again and again, and must not fill the three places
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')
const pre = /^server-pre-v\d+-.*\.db$/
const preBuild = /^server-pre-build-.*\.db$/
const auto = /^server-auto-.*\.db$/
const failed = /^server-auto-.*\.bad$/

const backupPath = (dataRoot: string, tag: string): string => {
  const dir = path.join(dataRoot, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, `server-${tag}-${stamp()}.db`)
}

/** Consistent snapshot (VACUUM INTO works under WAL) at <dataRoot>/backups/server-<tag>-<ts>.db. Written as .part and renamed, so a killed copy never counts as a backup; with `check` also not one with damage in it. Throws on failure. Blocks the thread: only for the copies at boot, before a new version changes the data. */
export function backupDb(db: DB, dataRoot: string, tag: string, check = false): string {
  const out = backupPath(dataRoot, tag), part = `${out}.part`
  try {
    db.prepare('VACUUM INTO ?').run(part) // fails on most damage, but copies an index as it is
    const damage = check && checkDb(part)
    if (damage) throw Object.assign(new Error(damage), { code: 'SQLITE_CORRUPT' })
    fs.renameSync(part, out)
  } catch (e) { fs.rmSync(part, { force: true }); throw e }
  return out
}

const DAY = 24 * 3600_000
/**
 * Newest first by the time in the name, not the file's date: copying the data folder changes that, and plain name order would put every server-pre-* over every server-auto-*.
 * A copy dated over a day ahead was made while the clock was wrong. It comes last, so it cannot pass for the newest or push real ones out. A clock that is a few hours off changes nothing.
 */
function newestFirst(dir: string, names: string[]): { f: string; n: string; m: number }[] {
  const ahead = Date.now() + DAY
  return names.map((n) => ({ f: path.join(dir, n), n, m: madeAt(path.join(dir, n)) }))
    .sort((a, b) => Number(a.m > ahead) - Number(b.m > ahead) || b.m - a.m || b.n.localeCompare(a.n, 'en', { numeric: true }))
}

const CHECK = new URL('./dbcheck.worker.ts', import.meta.url).href
/** What is wrong with a database file, '' when nothing is. Reads all of it on a worker thread, so a large one does not freeze requests. Throws when it could not be checked. */
export async function damageIn(file: string): Promise<string> {
  const left = ['-wal', '-shm'].map((x) => file + x).filter((f) => !fs.existsSync(f)) // opening a WAL database read-only leaves these behind
  try { return await soloWorker<string>(CHECK, { file }, ON_DEMAND_TIMEOUT_MS) } finally { for (const f of left) fs.rmSync(f, { force: true }) }
}

/**
 * Same snapshot through SQLite's online backup API: copies in slices between event-loop turns, so a large database does not freeze requests and streams. It copies damage as it is, so the copy
 * is checked before it gets its name. One that fails is kept as .bad (the last one only), which nothing takes for a backup.
 */
export async function backupDbAsync(db: DB, dataRoot: string, tag: string): Promise<string> {
  const out = backupPath(dataRoot, tag), part = `${out}.part`
  try {
    await db.backup(part)
    const damage = await damageIn(part)
    if (damage) {
      const dir = path.dirname(out), bad = path.basename(out).replace(/db$/, 'bad')
      fs.renameSync(part, path.join(dir, bad))
      for (const n of fs.readdirSync(dir)) if (failed.test(n) && n !== bad) fs.rmSync(path.join(dir, n), { force: true })
      throw Object.assign(new Error(damage), { code: 'SQLITE_CORRUPT' })
    }
    fs.renameSync(part, out)
    trackIo('db.backup', 'write', fs.statSync(out).size)
  } catch (e) { fs.rmSync(part, { force: true }); throw e }
  return out
}

/** Why the last daily copy was not kept. `damaged`: the database, or the copy of it, has damage in it; else the copy could not be made or checked. `backup`: the newest copy that passes the same check. `unchecked`: none did, but at least one could not be checked, so there may be a good one. */
export interface BackupProblem { at: number; error: string; damaged: boolean; backup?: string; backupAt?: number; unchecked?: boolean }
const PROBLEM_KEY = 'backupProblem'
/** Set by a daily run that failed, gone after the next good one. Stays across restarts. */
export const lastBackupProblem = (db: DB): BackupProblem | undefined => { const v = kvGet(db, PROBLEM_KEY); return v ? (JSON.parse(v) as BackupProblem) : undefined }

/** Goes on past a copy it cannot check, as a restore does. */
async function newestGood(dataRoot: string): Promise<Pick<BackupProblem, 'backup' | 'backupAt' | 'unchecked'>> {
  let unchecked = false
  for (const c of newestFirst(path.join(dataRoot, 'backups'), dbCopies(dataRoot))) {
    try { if (!(await damageIn(c.f))) return { backup: c.n, backupAt: c.m } } catch (e) { unchecked = true; log.warn('backup', `[backup] could not check ${c.n}:`, { extra: errMsg(e) }) }
  }
  return unchecked ? { unchecked } : {}
}

/** Keep the newest `keep` files in dir matching `re`; other files are never touched. */
export function pruneBackups(dir: string, keep: number, re: RegExp = auto): void {
  if (!fs.existsSync(dir)) return
  for (const { f } of newestFirst(dir, fs.readdirSync(dir).filter((n) => re.test(n))).slice(keep)) fs.rmSync(f, { force: true })
}

/** Daily-ish rotating backup. Timer is unref'd; returns stop. Errors are logged and kept for lastBackupProblem, never thrown. A failed run deletes no copy and is tried again on the next tick. */
export function startDbBackups(db: DB, dataRoot: string, { everyMs = DAY, keep = 7 } = {}): (() => void) & { ready: Promise<void> } {
  const dir = path.join(dataRoot, 'backups')
  const run = async () => {
    try {
      const names = fs.existsSync(dir) ? fs.readdirSync(dir) : []
      for (const n of names) if (/\.db\.part(-\w+)?$/.test(n) && Date.now() - writtenAt(path.join(dir, n)) > 3600_000) fs.rmSync(path.join(dir, n), { force: true }) // a copy a killed server left behind
      const last = Math.max(0, ...names.filter((n) => auto.test(n)).map((n) => madeAt(path.join(dir, n))).filter((m) => m <= Date.now())) // one dated ahead says nothing about today
      const due = Date.now() - last >= everyMs
      if (due && freeBytes(dataRoot) < DISK_BACKUP_MIN_FREE) log.warn('backup', '[backup] automatic database backup skipped: under 2 GB free') // prunes below still free space
      else {
        if (due) await backupDbAsync(db, dataRoot, 'auto')
        db.prepare('DELETE FROM settings WHERE key=?').run(PROBLEM_KEY)
      }
      pruneBackups(dir, keep, auto)
      pruneBackups(dir, 3, pre)
      for (const n of names) if (failed.test(n) && Date.now() - madeAt(path.join(dir, n)) > keep * everyMs) fs.rmSync(path.join(dir, n), { force: true }) // as old as the oldest copy
    } catch (e) {
      log.error('backup', '[backup] failed:', { extra: errMsg(e) })
      try {
        const good = await newestGood(dataRoot)
        kvSet(db, PROBLEM_KEY, JSON.stringify({ at: Date.now(), error: errMsg(e), damaged: corrupt(e), ...good } satisfies BackupProblem))
      } catch (x) { log.error('backup', '[backup] could not save why:', { extra: errMsg(x) }) }
    }
  }
  let running: Promise<void> | undefined
  const tick = () => (running ??= run().finally(() => { running = undefined }))
  const ready = tick()
  const t = setInterval(() => void tick(), Math.min(everyMs, 3600_000))
  t.unref()
  return Object.assign(() => clearInterval(t), { ready })
}

/** Tiny JSON-document table, insertion-ordered (rowid is stable across upserts). */
export class Coll<T extends object> {
  constructor(private db: DB, private table: string, private idKey = 'id', allow: readonly string[] = COLLS) {
    if (!allow.includes(table)) throw new Error(`unknown collection ${table}`)
  }
  private parse = (r: unknown): T => JSON.parse((r as { data: string }).data) as T
  get(id: string): T | undefined {
    const r = this.db.prepare(`SELECT data FROM ${this.table} WHERE id=?`).get(id)
    return r ? this.parse(r) : undefined
  }
  list(agentId?: string): T[] {
    const rows = agentId
      ? this.db.prepare(`SELECT data FROM ${this.table} WHERE agent_id=? ORDER BY rowid`).all(agentId)
      : this.db.prepare(`SELECT data FROM ${this.table} ORDER BY rowid`).all()
    return rows.map(this.parse)
  }
  put(o: T): T {
    const rec = o as Record<string, unknown>
    this.db
      .prepare(
        `INSERT INTO ${this.table}(id, agent_id, data) VALUES(?,?,?)
         ON CONFLICT(id) DO UPDATE SET agent_id=excluded.agent_id, data=excluded.data`,
      )
      .run(String(rec[this.idKey]), (rec.agentId as string | undefined) ?? null, JSON.stringify(o))
    return o
  }
  del(id: string): boolean {
    return this.db.prepare(`DELETE FROM ${this.table} WHERE id=?`).run(id).changes > 0
  }
  delByAgent(agentId: string): void {
    this.db.prepare(`DELETE FROM ${this.table} WHERE agent_id=?`).run(agentId)
  }
}

export const kvGet = (db: DB, key: string): string | undefined =>
  (db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined)?.value
export const kvSet = (db: DB, key: string, value: string): void => {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value)
}
