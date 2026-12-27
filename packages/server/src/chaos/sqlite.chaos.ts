// SQLite under SIGKILL and corruption. Runs the real DB layer in a child process (fixtures/db-writer.ts).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { Coll, backupDb, openDb } from '../db.js'

const fx = (n: string) => path.join(import.meta.dirname, 'fixtures', n)
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bh-chaos-sql-'))

/** Spawns a fixture, resolves with the child after its first stdout line. */
function start(script: string, ...args: string[]): Promise<ChildProcess> {
  const c = spawn(process.execPath, ['--import', 'tsx', fx(script), ...args], { stdio: ['ignore', 'pipe', 'inherit'] })
  return new Promise((res, rej) => {
    c.once('error', rej)
    c.once('exit', (code) => rej(new Error(`${script} exited early (${code})`)))
    c.stdout!.once('data', () => (c.removeAllListeners('exit'), res(c)))
  })
}
const kill = (c: ChildProcess) => new Promise<void>((r) => (c.once('exit', () => r()), c.kill('SIGKILL')))

test('SIGKILL mid-write x5: integrity ok, reopens, no half-applied record/card pair', async () => {
  const root = tmp()
  let total = 0
  for (let round = 0; round < 5; round++) {
    const c = await start('db-writer.ts', root)
    await new Promise((r) => setTimeout(r, 150 + round * 90)) // land in different phases of the loop
    await kill(c)
    const db = openDb(root) // also proves a boot over a WAL left by a killed writer works
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
    const ap = new Coll<{ id: string; entryId: string; status: string }>(db, 'approvals')
    for (const rec of ap.list()) {
      const row = db.prepare('SELECT data FROM entries WHERE entry_id=?').get(rec.entryId) as { data: string } | undefined
      assert.ok(row, `record ${rec.id} has no card: half-applied insert`)
      assert.equal((JSON.parse(row.data) as { body: { status: string } }).body.status, rec.status, `record ${rec.id} and its card disagree: half-applied update`)
    }
    total = ap.list().length
    db.close()
  }
  assert.ok(total > 0, 'writer never committed anything')
  fs.rmSync(root, { recursive: true, force: true })
})

test('second connection waits for a held write lock instead of SQLITE_BUSY', async () => {
  const root = tmp()
  openDb(root).close()
  const c = await start('db-hold-lock.ts', root, '600')
  const db = openDb(root)
  const t0 = Date.now()
  db.prepare("INSERT INTO settings(key,value) VALUES('k','v')").run()
  assert.ok(Date.now() - t0 > 200, 'write did not wait for the lock')
  db.close()
  await new Promise((r) => c.once('exit', r))
  fs.rmSync(root, { recursive: true, force: true })
})

test('corrupt server.db: restored from the newest good backup, bad file kept aside', () => {
  const root = tmp()
  let db = openDb(root)
  db.prepare("INSERT INTO settings(key,value) VALUES('keep','me')").run()
  backupDb(db, root, 'auto')
  db.close()
  const file = path.join(root, 'server.db')
  const bad = Buffer.alloc(8192, 0xab)
  fs.writeFileSync(file, bad)
  fs.rmSync(file + '-wal', { force: true })
  fs.rmSync(file + '-shm', { force: true })
  db = openDb(root)
  assert.equal((db.prepare("SELECT value FROM settings WHERE key='keep'").get() as { value: string }).value, 'me')
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  db.close()
  const aside = fs.readdirSync(root).filter((n) => n.startsWith('server.db.corrupt-'))
  assert.equal(aside.length, 1)
  assert.deepEqual(fs.readFileSync(path.join(root, aside[0]!)), bad) // nothing deleted
  fs.rmSync(root, { recursive: true, force: true })
})

test('corrupt server.db: newer server-auto backup beats an older server-pre one', () => {
  const root = tmp()
  const mk = (val: string) => { const db = openDb(root); db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('k',?)").run(val); return db }
  let db = mk('old')
  const pre = backupDb(db, root, 'pre-v9')
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('k','new')").run()
  const auto = backupDb(db, root, 'auto')
  db.close()
  fs.renameSync(pre, path.join(path.dirname(pre), 'server-pre-v9-2026-01-01T00-00-00-000Z.db')) // 'pre' sorts after 'auto' by name; only the time in it says which is fresher
  fs.writeFileSync(path.join(root, 'server.db'), Buffer.alloc(8192, 0xab))
  fs.rmSync(path.join(root, 'server.db-wal'), { force: true })
  fs.rmSync(path.join(root, 'server.db-shm'), { force: true })
  db = openDb(root)
  assert.equal((db.prepare("SELECT value FROM settings WHERE key='k'").get() as { value: string }).value, 'new')
  db.close()
  assert.ok(auto)
  fs.rmSync(root, { recursive: true, force: true })
})

test('corrupt server.db with no backup: three starts fail loudly, file moved aside once, never replaced by an empty db', () => {
  for (const byte of [0xcd, 0]) { // garbage, and the zeros a power cut leaves
    const root = tmp()
    fs.writeFileSync(path.join(root, 'server.db'), Buffer.alloc(8192, byte))
    for (let i = 1; i <= 3; i++) {
      assert.throws(() => openDb(root), /Tabs did not start: its database is damaged/, `start ${i}`)
      assert.equal(fs.existsSync(path.join(root, 'server.db')), false, `start ${i}`)
    }
    assert.equal(fs.readdirSync(root).filter((n) => n.startsWith('server.db.corrupt-')).length, 1)
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('mid-file garbage opens fine (only integrity_check sees it); truncation is recovered from backup', () => {
  const root = tmp()
  let db = openDb(root)
  for (let i = 0; i < 400; i++) db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(`k${i}`, 'v'.repeat(500))
  backupDb(db, root, 'auto')
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
  const file = path.join(root, 'server.db')
  const fd = fs.openSync(file, 'r+')
  fs.writeSync(fd, Buffer.alloc(4096, 0xff), 0, 4096, 8192)
  fs.closeSync(fd)
  const probe = new Database(file)
  assert.notEqual(probe.pragma('integrity_check', { simple: true }), 'ok')
  probe.close()
  fs.truncateSync(file, 50)
  db = openDb(root)
  assert.ok((db.prepare('SELECT count(*) c FROM settings').get() as { c: number }).c >= 400)
  db.close()
  fs.rmSync(root, { recursive: true, force: true })
})
