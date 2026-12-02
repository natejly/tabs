import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { backupDb, kvGet, kvSet, MIGRATIONS, openDb } from './db.js'

// fixtures/server-12.6.2.db was written by better-sqlite3 12.6.2 (WAL, schema version 1, rows incl. FTS-visible chat text). This opens it with the installed (13.x) driver.
const FIXTURE = path.join(import.meta.dirname, 'fixtures', 'server-12.6.2.db')
const fresh = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-db12-'))
  fs.copyFileSync(FIXTURE, path.join(root, 'server.db'))
  return root
}

test('a server.db created by better-sqlite3 12.x opens unchanged, migrates, and keeps every row', () => {
  const root = fresh()
  const old = new Database(path.join(root, 'server.db'), { readonly: true }) // a copy: opening the fixture itself would leave -wal/-shm files beside it
  assert.equal(old.pragma('user_version', { simple: true }), 1, 'the fixture is the old schema')
  old.close()
  const db = openDb(root)
  try {
    assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length, 'the remaining migrations ran under 13.x')
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal')
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
    assert.equal(kvGet(db, 'owner.name'), 'fixture-owner')
    assert.equal(kvGet(db, 'blob.hex'), '000102faff')
    assert.equal((db.prepare('SELECT count(*) c FROM entries').get() as { c: number }).c, 4)
    assert.deepEqual(JSON.parse((db.prepare("SELECT data FROM agents WHERE id='a1'").get() as { data: string }).data), { id: 'a1', name: 'Fixture Bot', kind: 'bot' })
    const uni = db.prepare("SELECT json_extract(data,'$.body.text') t FROM entries WHERE entry_id='e3'").get() as { t: string }
    assert.ok(uni.t.includes('éè中文'), 'unicode text survives')
    // a pre-migration backup of the old file was taken because it held data
    assert.ok(fs.readdirSync(path.join(root, 'backups')).some((n) => /^server-.*\.db$/.test(n)), 'pre-migration backup exists')
  } finally { db.close() }
})

test('writes, backups and a WAL reopen work on the 12.x-created file', () => {
  const root = fresh()
  const db = openDb(root)
  kvSet(db, 'after', 'upgrade')
  const out = backupDb(db, root, 'check')
  db.close()
  const b = new Database(out, { readonly: true })
  assert.equal(b.pragma('integrity_check', { simple: true }), 'ok')
  assert.equal((b.prepare("SELECT value FROM settings WHERE key='after'").get() as { value: string }).value, 'upgrade')
  assert.equal((b.prepare("SELECT value FROM settings WHERE key='owner.name'").get() as { value: string }).value, 'fixture-owner')
  b.close()
  const again = openDb(root)
  assert.equal(kvGet(again, 'after'), 'upgrade')
  again.close()
})
