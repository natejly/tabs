import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { disk } from './uploads/blobs.js'
import { GB } from './uploads/limits.js'
import { MIGRATIONS, migrate, openDb, pruneBackups, startDbBackups } from './db.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bh-mig-'))
const ver = (db: Database.Database) => db.pragma('user_version', { simple: true })
const backups = (d: string) => (fs.existsSync(path.join(d, 'backups')) ? fs.readdirSync(path.join(d, 'backups')) : [])

test('fresh db is versioned with no backup', () => {
  const d = tmp()
  const db = openDb(d)
  assert.equal(ver(db), MIGRATIONS.length)
  db.close()
  assert.deepEqual(backups(d), [])
})

test('existing v0 db is backed up before migrating', () => {
  const d = tmp()
  let db = openDb(d)
  db.prepare("INSERT INTO settings(key,value) VALUES('k','v')").run()
  db.pragma('user_version = 0')
  db.close()
  db = openDb(d)
  assert.equal(ver(db), MIGRATIONS.length)
  db.close()
  const [b] = backups(d)
  assert.match(b!, /^server-pre-v\d+-/)
  const bk = new Database(path.join(d, 'backups', b!), { readonly: true })
  assert.equal((bk.prepare("SELECT value FROM settings WHERE key='k'").get() as { value: string }).value, 'v')
  bk.close()
})

test('failing migration rolls back and throws', () => {
  const db = new Database(':memory:')
  const ms = [() => {}, (x: Database.Database) => { x.exec('CREATE TABLE t(a)'); throw new Error('boom') }]
  assert.throws(() => migrate(db, undefined, ms), /boom/)
  assert.equal(ver(db), 1)
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='t'").get(), undefined)
  db.close()
})

test('downgrade throws', () => {
  const db = new Database(':memory:')
  db.pragma(`user_version = ${MIGRATIONS.length + 1}`)
  assert.throws(() => migrate(db), /newer than this app/)
  db.close()
})

test('pruneBackups keeps newest N and ignores other files', () => {
  const d = tmp()
  for (const n of ['server-auto-1.db', 'server-auto-2.db', 'server-auto-3.db', 'notes.txt', 'server-pre-v1-1.db']) fs.writeFileSync(path.join(d, n), '')
  pruneBackups(d, 2)
  assert.deepEqual(fs.readdirSync(d).sort(), ['notes.txt', 'server-auto-2.db', 'server-auto-3.db', 'server-pre-v1-1.db'])
})

test('startDbBackups writes a backup and stops', async () => {
  const d = tmp()
  const db = openDb(d)
  const stop = startDbBackups(db, d)
  await stop.ready
  assert.equal(backups(d).filter((n) => n.startsWith('server-auto-')).length, 1)
  stop()
  db.close()
})

const lowDisk = (free: number, f: () => void) => { const was = disk.free; disk.free = () => free; try { f() } finally { disk.free = was } }

test('startDbBackups skips the automatic write under 2 GB but still prunes; exactly 2 GB writes', async () => {
  const d = tmp()
  const db = openDb(d)
  const dir = path.join(d, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  for (let i = 1; i <= 5; i++) { fs.writeFileSync(path.join(dir, `server-auto-1999-0${i}.db`), ''); fs.utimesSync(path.join(dir, `server-auto-1999-0${i}.db`), i, i) } // old, so one is due
  let r: Promise<void> | undefined
  lowDisk(2 * GB - 1, () => { const s = startDbBackups(db, d, { keep: 2 }); r = s.ready; s() })
  await r
  assert.deepEqual(backups(d).sort(), ['server-auto-1999-04.db', 'server-auto-1999-05.db'])
  lowDisk(2 * GB, () => { const s = startDbBackups(db, d, { keep: 2 }); r = s.ready; s() })
  await r
  assert.equal(backups(d).length, 2) // one new, pruned back to keep
  assert.ok(backups(d).some((n) => !/1999/.test(n)), 'a real backup was written')
  db.close()
})

test('the pre-migration safety backup refuses a disk too full for the copy, with a readable error', () => {
  const d = tmp()
  let db = openDb(d)
  db.pragma('user_version = 0')
  db.close()
  lowDisk(1, () => assert.throws(() => openDb(d), /Not enough free disk space to back up the database/))
  db = openDb(d)
  db.close()
  assert.match(backups(d)[0]!, /^server-pre-v\d+-/)
})

test('pre-migration pruning keeps the newest by version number (v10 outranks v9)', () => {
  const d = tmp()
  for (const n of ['server-pre-v4-a.db', 'server-pre-v9-a.db', 'server-pre-v10-a.db', 'server-pre-v11-a.db']) fs.writeFileSync(path.join(d, n), '')
  pruneBackups(d, 3, /^server-pre-v\d+-.*\.db$/)
  assert.deepEqual(fs.readdirSync(d).sort(), ['server-pre-v10-a.db', 'server-pre-v11-a.db', 'server-pre-v9-a.db'])
})

test('v4 renames only the main Bot named Boathouse to Tabby, once', () => {
  const d = tmp()
  let db = openDb(d)
  const put = (id: string, name: string, isMain: boolean) => db.prepare('INSERT INTO agents(id, agent_id, data) VALUES(?,?,?)').run(id, id, JSON.stringify({ id, name, isMain }))
  put('m', 'Boathouse', true); put('o', 'Boathouse', false); put('c', 'Schoolwork', true)
  db.pragma('user_version = 3')
  db.close()
  for (let i = 0; i < 2; i++) { // second boot is a no-op
    db = openDb(d)
    const name = (id: string) => JSON.parse((db.prepare('SELECT data FROM agents WHERE id=?').get(id) as { data: string }).data).name
    assert.deepEqual([name('m'), name('o'), name('c')], ['Tabby', 'Boathouse', 'Schoolwork'])
    db.close()
  }
  db = openDb(d)
  db.prepare("UPDATE agents SET data=json_set(data,'$.name','Boathouse') WHERE id='m'").run() // owner renamed it back: left alone
  db.close()
  db = openDb(d)
  assert.equal(JSON.parse((db.prepare("SELECT data FROM agents WHERE id='m'").get() as { data: string }).data).name, 'Boathouse')
  db.close()
})
