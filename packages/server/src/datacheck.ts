import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { LOCK_FILE, LOCK_NOTE } from '@boathouse/protocol/datalock'
import type { ClaudeClient } from './claude.js'
import { loadConfig } from './config.js'
import { createCtx, migrateAll } from './ctx.js'
import { inUseText, lockDataRoot } from './datalock.js'
import type { DB } from './db.js'
import { open } from './secrets.js'
import { errMsg } from './util.js'

const LIST_MAX = 200

export interface DataCheck {
  ok: boolean
  /** Why it is not. */
  problems: string[]
  schema: { from: number; to: number }
  /** Rows per table, before and after the migrations. A table that is new has no "before". */
  rows: Record<string, { before?: number; after: number }>
  integrity: string
  /** Stored sign-ins and keys: how many this folder's key opens, and where the others are. `keychain`: sealed with a key kept outside the folder. */
  secrets: { found: number; opened: number; keychain: number; failed: { table: string; id: string }[] }
  failedMigrations: { plugin: string; error: string }[]
  /** Files the migrations made, changed or removed, besides the database. At most 200 are named. */
  changedFiles: { count: number; files: string[] }
  /** The migrations change files, or were not allowed to: only a run on a full copy of the folder tells whether they work. */
  needsFullCopy: boolean
}

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`
/** Tables that hold data of their own: not SQLite's, nor the ones behind a search index. */
function rowCounts(db: DB): Record<string, number> {
  const all = db.prepare("SELECT name, type FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]
  return Object.fromEntries(all.map(({ name }) => [name, (db.prepare(`SELECT count(*) n FROM ${quote(name)}`).get() as { n: number }).n]))
}

/** Everything in the folder except the database, its lock, logs and the copies a migration makes first. */
function fileStamps(root: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (dir: string): void => {
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const abs = path.join(dir, e.name)
      if (dir === root && (/^server\.db(-|$)/.test(e.name) || [LOCK_FILE, LOCK_NOTE, 'logs', 'backups'].includes(e.name))) continue
      if (e.isDirectory()) { walk(abs); continue }
      try { const s = fs.lstatSync(abs); out.set(path.relative(root, abs), `${s.size}:${s.mtimeMs}:${s.ino}`) } catch { /* gone meanwhile */ }
    }
  }
  walk(root)
  return out
}

/** Sealed values (secrets.ts) in a stored document, also in JSON kept as text inside JSON. One is always a whole string, so words around it mean somebody wrote about it. */
const SEALED = /(?<=^|")(v1|k1):[A-Za-z0-9+/]{38,}={0,2}(?=$|["\\\s])/g

function openSecrets(db: DB, root: string): DataCheck['secrets'] {
  const out: DataCheck['secrets'] = { found: 0, opened: 0, keychain: 0, failed: [] }
  // Never through the code that makes a missing key: a new one would open nothing and hide what is wrong.
  const hasKey = fs.existsSync(path.join(root, 'secrets.key'))
  const look = (table: string, id: string, text: string): void => {
    for (const [value, kind] of text.matchAll(SEALED)) {
      if (kind === 'k1') { out.keychain++; continue }
      out.found++
      try { if (!hasKey) throw new Error('no key'); open(root, value); out.opened++ } catch { if (out.failed.length < LIST_MAX) out.failed.push({ table, id }) }
    }
  }
  const docs = db.prepare("SELECT m.name FROM sqlite_master m WHERE m.type='table' AND m.name NOT IN ('entries', 'messages', 'bot_threads') AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name='data') AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name='id')").all() as { name: string }[] // not the chats: text somebody pasted there is not a stored sign-in
  for (const { name } of docs) for (const r of db.prepare(`SELECT id, data FROM ${quote(name)}`).iterate() as Iterable<{ id: unknown; data: unknown }>) look(name, String(r.id), String(r.data))
  for (const r of db.prepare('SELECT key, value FROM settings').iterate() as Iterable<{ key: string; value: string }>) look('settings', r.key, r.value)
  const dir = path.join(root, 'credentials')
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) { try { look('credentials', f, fs.readFileSync(path.join(dir, f), 'utf8')) } catch { /* not a file of ours */ } }
  return out
}

const refuse = (): never => { throw new Error('A data check calls no model') }
const noModel: ClaudeClient = { stream: async () => refuse(), review: async () => refuse() }

/**
 * Can this version run on the data in `root`? Brings the folder up to date, as a start would, and looks at the result. It changes the folder, so give it a copy.
 * No turn, routine, job or listener starts. Throws when there is no usable database, or a server has the folder.
 */
export async function checkData(root: string): Promise<DataCheck> {
  if (!fs.existsSync(root)) throw new Error(`There is no folder ${root}`)
  const cfg = { ...loadConfig({}, root), requireData: true, dbCorrupt: 'stop' as const }
  const lock = await lockDataRoot(root, 0)
  if (lock.inUse) throw new Error(inUseText(root, lock.inUse.by))
  try {
    const file = path.join(root, 'server.db')
    let before: Record<string, number> = {}, from = 0
    if (fs.existsSync(file)) {
      const db = new Database(file, { readonly: true })
      try { from = db.pragma('user_version', { simple: true }) as number; before = rowCounts(db) } catch { /* createCtx says what is wrong */ } finally { db.close() }
    }
    const files = fileStamps(root)
    const ctx = createCtx({ cfg, claude: noModel })
    try {
      ctx.boot.quiet = true // never opened, so whatever a migration sends or puts off stays put
      ctx.loop.holdResumes()
      ctx.tasks.stop()
      await migrateAll(ctx)
      const integrity = (ctx.db.pragma('integrity_check(5)') as { integrity_check: string }[]).map((r) => r.integrity_check).join('; ')
      const secrets = openSecrets(ctx.db, root)
      const { failedMigrations } = ctx.boot
      const after = rowCounts(ctx.db)
      const now = fileStamps(root)
      const changed = [...new Set([...files.keys(), ...now.keys()])].filter((f) => files.get(f) !== now.get(f)).sort()
      const problems = [
        ...failedMigrations.map((f) => `The "${f.plugin}" data could not be brought up to date: ${f.error}`),
        ...(integrity === 'ok' ? [] : [`The database is damaged: ${integrity}`]),
        ...(secrets.found && !secrets.opened ? [`None of the ${secrets.found} stored sign-ins and keys can be opened: ${fs.existsSync(path.join(root, 'secrets.key')) ? 'secrets.key is not the one they were stored with' : 'secrets.key is missing'}`] : []),
      ]
      return {
        ok: !problems.length, problems, schema: { from, to: ctx.db.pragma('user_version', { simple: true }) as number },
        rows: Object.fromEntries(Object.entries(after).map(([t, n]) => [t, { ...(t in before ? { before: before[t] } : {}), after: n }])),
        integrity, secrets, failedMigrations, changedFiles: { count: changed.length, files: changed.slice(0, LIST_MAX) },
        needsFullCopy: changed.length > 0 || failedMigrations.some((f) => /\b(EROFS|EACCES|EPERM)\b/.test(f.error)),
      }
    } finally {
      ctx.tasks.stop()
      ctx.scheduler.stop()
      await ctx.plugins.stop()
      ctx.db.close()
    }
  } finally { lock.release() }
}
export const failedCheck = (e: unknown): { ok: false; problems: string[] } => ({ ok: false, problems: [errMsg(e)] })
