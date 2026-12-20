import Database from 'better-sqlite3'
import { trackIo } from './iometer.js'
import fs from 'node:fs'
import path from 'node:path'
import { errMsg } from './util.js'
import { log } from './log.js'
import { freeBytes } from './uploads/blobs.js'
import { DISK_BACKUP_MIN_FREE } from './uploads/limits.js'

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

const corrupt = (e: unknown) => /^SQLITE_(CORRUPT|NOTADB)/.test((e as { code?: string })?.code ?? '')

/** The bad file (plus -wal/-shm) is moved aside to server.db.corrupt-<ts>, never deleted; the newest backup that passes integrity_check takes its place. Returns its name, or undefined when there is none. */
function restoreFromBackup(dataRoot: string): string | undefined {
  const file = path.join(dataRoot, 'server.db'), ts = stamp()
  for (const x of ['', '-wal', '-shm']) if (fs.existsSync(file + x)) fs.renameSync(file + x, `${file}.corrupt-${ts}${x}`)
  const dir = path.join(dataRoot, 'backups')
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^server-.*\.db$/.test(n)).map((n) => ({ n, m: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.m - a.m).map((x) => x.n) : [] // newest by mtime: names sort server-pre-* over server-auto-* regardless of age
  for (const n of names) {
    try {
      const t = new Database(path.join(dir, n), { readonly: true })
      const ok = t.pragma('integrity_check', { simple: true }) === 'ok'
      t.close()
      if (!ok) continue
      fs.copyFileSync(path.join(dir, n), file)
      return n
    } catch { /* unreadable backup: try the next older one */ }
  }
  return undefined
}

export function openDb(dataRoot: string | ':memory:', extra: { colls: string[]; schema: string[] } = { colls: [], schema: [] }): DB {
  try { return openDbOnce(dataRoot, extra) } catch (e) {
    if (dataRoot === ':memory:' || !corrupt(e)) throw e
    const restored = restoreFromBackup(dataRoot)
    log.error('db', `[db] server.db is corrupt (${errMsg(e)}); moved aside to server.db.corrupt-*. ${restored ? `Restored from backups/${restored}; changes since that backup are lost.` : 'No usable backup; refusing to start on an empty database. Restore a backup by hand.'}`)
    if (!restored) throw e
    const db = openDbOnce(dataRoot, extra)
    // Clients may hold updatedSeq values from after this older copy: jump the counter far past anything they could have seen so none of their cursors sit ahead of the server.
    kvSet(db, 'updatedSeqMark', String((Number(kvGet(db, 'updatedSeqMark')) || 0) + 1_000_000))
    return db
  }
}

function openDbOnce(dataRoot: string | ':memory:', extra: { colls: string[]; schema: string[] }): DB {
  const file = dataRoot === ':memory:' ? undefined : path.join(dataRoot, 'server.db')
  const hadData = !!file && fs.existsSync(file) && fs.statSync(file).size > 0
  const db = new Database(file ?? dataRoot)
  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000') // a second connection (backup, tool, helper) waits for the write lock instead of throwing SQLITE_BUSY
  db.exec(SCHEMA)
  for (const t of [...COLLS, ...extra.colls]) db.exec(`CREATE TABLE IF NOT EXISTS ${t}(id TEXT PRIMARY KEY, agent_id TEXT, data TEXT NOT NULL)`)
  for (const s of extra.schema) db.exec(s)
  try { migrate(db, hadData ? file : undefined) } catch (e) { db.close(); throw e }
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

/** Runs pending migrations, each in its own transaction with the version bump. `file` = existing data to snapshot first. */
export function migrate(db: DB, file?: string, migrations = MIGRATIONS): void {
  const cur = db.pragma('user_version', { simple: true }) as number
  if (cur > migrations.length) throw new Error(`database schema v${cur} is newer than this app supports (v${migrations.length}); update the app`)
  if (cur === migrations.length) return
  if (file) {
    // VACUUM INTO writes a full copy: say so plainly instead of dying inside SQLite on a full disk (which would loop the desktop's restarts).
    const need = fs.statSync(file).size, free = freeBytes(path.dirname(file))
    if (free < need) throw new Error(`Not enough free disk space to back up the database before upgrading it (${Math.ceil(need / 1048576)} MB needed, ${Math.floor(free / 1048576)} MB free). Free some space and start Tabs again.`)
    backupDb(db, path.dirname(file), `pre-v${migrations.length}`)
  }
  // The desktop splash reads this file: "Finishing update · step n of m". Best effort, removed when done.
  const progress = file ? path.join(path.dirname(file), 'upgrade-progress.json') : undefined
  try {
    for (let v = cur; v < migrations.length; v++) {
      if (progress) try { fs.writeFileSync(progress, JSON.stringify({ step: v - cur + 1, of: migrations.length - cur })) } catch { /* cosmetic */ }
      db.transaction(() => {
        migrations[v]!(db)
        db.pragma(`user_version = ${v + 1}`)
      })()
    }
  } finally { if (progress) fs.rmSync(progress, { force: true }) }
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')
const pre = /^server-pre-v\d+-.*\.db$/
const auto = /^server-auto-.*\.db$/

const backupPath = (dataRoot: string, tag: string): string => {
  const dir = path.join(dataRoot, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, `server-${tag}-${stamp()}.db`)
}

/** Consistent snapshot (VACUUM INTO works under WAL) at <dataRoot>/backups/server-<tag>-<ts>.db. Written as .part and renamed, so a killed copy never counts as a backup. Throws on failure. Blocks the thread: only for the pre-migration copy at boot. */
export function backupDb(db: DB, dataRoot: string, tag: string): string {
  const out = backupPath(dataRoot, tag), part = `${out}.part`
  try { db.prepare('VACUUM INTO ?').run(part); fs.renameSync(part, out) } catch (e) { fs.rmSync(part, { force: true }); throw e }
  return out
}

/** Same snapshot through SQLite's online backup API: copies in slices between event-loop turns, so a large database does not freeze requests and streams. */
export async function backupDbAsync(db: DB, dataRoot: string, tag: string): Promise<string> {
  const out = backupPath(dataRoot, tag), part = `${out}.part`
  try { await db.backup(part); fs.renameSync(part, out); trackIo('db.backup', 'write', fs.statSync(out).size) } catch (e) { fs.rmSync(part, { force: true }); throw e }
  return out
}

/** Keep the newest `keep` files in dir matching `re`; other files are never touched. Names sort numerically, so pre-v10 outranks pre-v9. */
export function pruneBackups(dir: string, keep: number, re: RegExp = auto): void {
  if (!fs.existsSync(dir)) return
  for (const f of fs.readdirSync(dir).filter((n) => re.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).reverse().slice(keep)) fs.rmSync(path.join(dir, f), { force: true })
}

/** Daily-ish rotating backup. Timer is unref'd; returns stop. Errors are logged, never thrown. */
export function startDbBackups(db: DB, dataRoot: string, { everyMs = 24 * 3600_000, keep = 7 } = {}): (() => void) & { ready: Promise<void> } {
  const dir = path.join(dataRoot, 'backups')
  const run = async () => {
    try {
      if (fs.existsSync(dir)) for (const n of fs.readdirSync(dir)) if (n.endsWith('.db.part') && Date.now() - fs.statSync(path.join(dir, n)).mtimeMs > 3600_000) fs.rmSync(path.join(dir, n), { force: true }) // a copy a killed server left behind
      const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => auto.test(n)).sort() : []
      const last = names.length ? fs.statSync(path.join(dir, names[names.length - 1]!)).mtimeMs : 0
      if (Date.now() - last >= everyMs) {
        if (freeBytes(dataRoot) < DISK_BACKUP_MIN_FREE) log.warn('backup', '[backup] automatic database backup skipped: under 2 GB free') // prunes below still free space
        else await backupDbAsync(db, dataRoot, 'auto')
      }
      pruneBackups(dir, keep, auto)
      pruneBackups(dir, 3, pre)
    } catch (e) { log.error('backup', '[backup] failed:', { extra: errMsg(e) }) }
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
