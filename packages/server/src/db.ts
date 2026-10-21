import Database from 'better-sqlite3'
import path from 'node:path'

export type DB = Database.Database

const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, id);
CREATE TABLE IF NOT EXISTS entries(
  entry_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, session_id TEXT NOT NULL,
  seq INTEGER NOT NULL, updated_seq INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS entries_seq ON entries(agent_id, seq);
CREATE INDEX IF NOT EXISTS entries_upd ON entries(updated_seq);
CREATE TABLE IF NOT EXISTS credentials(machine_id TEXT PRIMARY KEY, hash TEXT NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mem_log(agent_id TEXT NOT NULL, idx INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, source TEXT, dead INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(agent_id, idx));
CREATE TABLE IF NOT EXISTS mem_tree(agent_id TEXT NOT NULL, lo INTEGER NOT NULL, hi INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY(agent_id, lo, hi));
`
// agents, routines, tasks, memories, documents, machines, approvals: JSON docs via Coll.
export const COLLS = ['agents', 'routines', 'tasks', 'memories', 'documents', 'machines', 'approvals', 'skills', 'suggestions', 'canvases', 'canvas_versions']

export function openDb(dataRoot: string | ':memory:', extra: { colls: string[]; schema: string[] } = { colls: [], schema: [] }): DB {
  const db = new Database(dataRoot === ':memory:' ? dataRoot : path.join(dataRoot, 'server.db'))
  db.pragma('journal_mode = WAL')
  db.exec(SCHEMA)
  for (const t of [...COLLS, ...extra.colls]) db.exec(`CREATE TABLE IF NOT EXISTS ${t}(id TEXT PRIMARY KEY, agent_id TEXT, data TEXT NOT NULL)`)
  for (const s of extra.schema) db.exec(s)
  return db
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
