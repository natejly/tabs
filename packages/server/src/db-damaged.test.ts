// What a damaged or missing server.db may do: put an older copy in place, or refuse on every start. Never open an empty app.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { disk } from './uploads/blobs.js'
import { backupDb, clearRestore, kvGet, kvSet, lastRestore, openDb } from './db.js'

const BAD = Buffer.alloc(8192, 0xab)
const names = (d: string, re: RegExp) => fs.readdirSync(d).filter((n) => re.test(n)).sort()
const aside = (d: string) => names(d, /^server\.db\.corrupt-/)
const at = (d: string, ...p: string[]) => path.join(d, ...p)

const made: string[] = []
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) })

/** A data folder; `copy` leaves one good backup that holds owner=me. */
function folder({ copy = false } = {}): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-dmg-'))
  made.push(d)
  if (!copy) return d
  const db = openDb(d)
  kvSet(db, 'owner', 'me')
  backupDb(db, d, 'auto')
  db.close()
  return d
}
const damage = (d: string, bytes = BAD) => { for (const x of ['-wal', '-shm']) fs.rmSync(at(d, `server.db${x}`), { force: true }); fs.writeFileSync(at(d, 'server.db'), bytes) }
const opens = (d: string, f: (db: ReturnType<typeof openDb>) => void) => { const db = openDb(d); try { f(db) } finally { db.close() } }
const patched = <K extends 'copyFileSync' | 'renameSync'>(k: K, f: (...a: Parameters<(typeof fs)[K]>) => void, run: () => void) => {
  const was = fs[k]
  fs[k] = ((...a: Parameters<(typeof fs)[K]>) => { f(...a); return (was as (...x: unknown[]) => unknown)(...a) }) as never
  try { run() } finally { fs[k] = was }
}

test('damaged with no copy: every start refuses with one plain message, and no empty database appears', () => {
  const d = folder()
  damage(d)
  for (let i = 1; i <= 3; i++) {
    assert.throws(() => openDb(d), (e: Error) => {
      const kept = at(d, aside(d)[0]!)
      return e.message.includes(`The damaged file is kept at ${kept}.`) && /To start fresh and empty instead, move every server\.db\.corrupt-\* file and the backups folder out of /.test(e.message) && !e.message.includes('\n')
    }, `start ${i}`)
    assert.equal(fs.existsSync(at(d, 'server.db')), false, `start ${i}`)
  }
  assert.equal(aside(d).length, 1)
  assert.deepEqual(fs.readFileSync(at(d, aside(d)[0]!)), BAD)
  // Starting fresh is possible, but only on purpose.
  fs.rmSync(at(d, aside(d)[0]!))
  opens(d, (db) => assert.equal(lastRestore(db), undefined))
})

test('damaged and every copy is unusable (garbage, or empty): refuses each time and leaves the copies alone', () => {
  const d = folder()
  fs.mkdirSync(at(d, 'backups'))
  fs.writeFileSync(at(d, 'backups/server-auto-1.db'), BAD)
  fs.writeFileSync(at(d, 'backups/server-auto-2.db'), '') // SQLite calls an empty file a healthy, empty database
  damage(d)
  for (let i = 1; i <= 3; i++) assert.throws(() => openDb(d), /no usable copy to restore/, `start ${i}`)
  assert.deepEqual(names(d, /^server\.db/), aside(d), 'neither server.db nor a half-made copy is left')
  assert.equal(aside(d).length, 1)
  assert.deepEqual(fs.readdirSync(at(d, 'backups')).sort(), ['server-auto-1.db', 'server-auto-2.db'])
})

test('a restore cut short between moving the bad file and placing the copy is done again on the next start', () => {
  const d = folder({ copy: true })
  damage(d)
  fs.writeFileSync(at(d, 'server.db-wal'), 'old wal')
  let moved = 0
  patched('renameSync', (_from, to) => { if (to === at(d, 'server.db')) throw new Error('killed'); if (String(to).includes('corrupt-') && ++moved > 1) throw new Error('killed') }, () => assert.throws(() => openDb(d), /killed/))
  assert.equal(fs.existsSync(at(d, 'server.db')), false)
  assert.ok(fs.existsSync(at(d, 'server.db-wal')) && fs.existsSync(at(d, 'server.db.restoring')), 'cut short right after the first rename')
  fs.writeFileSync(at(d, 'server.db.restoring'), 'half a copy')
  opens(d, (db) => {
    assert.equal(kvGet(db, 'owner'), 'me')
    assert.equal(lastRestore(db)!.kept, at(d, aside(d)[0]!))
  })
  assert.equal(aside(d).filter((n) => !/-(wal|shm)$/.test(n)).length, 1)
  assert.equal(fs.readFileSync(at(d, `${aside(d)[0]}-wal`), 'utf8'), 'old wal', 'the old -wal stays with the file it belongs to')
  assert.deepEqual(names(d, /restoring/), [])
})

test('a missing or 0-byte server.db beside a copy is restored, not taken for a first run', () => {
  for (const left of ['missing', 'empty']) {
    const d = folder({ copy: true })
    fs.rmSync(at(d, 'server.db'))
    if (left === 'empty') fs.writeFileSync(at(d, 'server.db'), '')
    opens(d, (db) => {
      assert.equal(kvGet(db, 'owner'), 'me', left)
      assert.ok(lastRestore(db) && !('kept' in lastRestore(db)!), 'there was no damaged file to keep')
    })
    assert.deepEqual(aside(d), [])
  }
})

test('a missing server.db is not blamed on an older incident that was over: neither its file nor its name is used', () => {
  const OLD = 'server.db.corrupt-2026-10-03T08-10-00-000Z'
  for (const usable of [true, false]) {
    const d = folder({ copy: true }) // the copy is from after the incident, so a database lived after it
    fs.rmSync(at(d, 'server.db'))
    fs.writeFileSync(at(d, OLD), BAD)
    fs.writeFileSync(at(d, 'server.db-wal'), 'new wal')
    if (usable) opens(d, (db) => {
      assert.equal(kvGet(db, 'owner'), 'me')
      assert.equal(lastRestore(db)!.kept, undefined)
    })
    else {
      fs.writeFileSync(at(d, 'backups', fs.readdirSync(at(d, 'backups'))[0]!), BAD)
      for (let i = 1; i <= 2; i++) assert.throws(() => openDb(d), /its database file is missing and no copy in .* can be used\./, `start ${i}`)
    }
    assert.deepEqual(aside(d).filter((n) => n.startsWith(OLD)), [OLD], 'the -wal of the missing database is not paired with the old file')
    const wal = aside(d).filter((n) => n.endsWith('-wal'))
    assert.deepEqual(wal.map((n) => fs.readFileSync(at(d, n), 'utf8')), ['new wal'])
  }
})

test('a -wal written after an incident says a database lived after it, even with no copy since', () => {
  const d = folder({ copy: true })
  const [copy] = fs.readdirSync(at(d, 'backups'))
  fs.renameSync(at(d, 'backups', copy!), at(d, 'backups/server-auto-2026-10-01T08-10-00-000Z.db'))
  fs.rmSync(at(d, 'server.db'))
  fs.writeFileSync(at(d, 'server.db.corrupt-2026-10-03T08-10-00-000Z'), BAD)
  fs.writeFileSync(at(d, 'server.db-wal'), 'new wal')
  opens(d, (db) => assert.equal(lastRestore(db)!.kept, undefined))
  assert.equal(fs.existsSync(at(d, 'server.db.corrupt-2026-10-03T08-10-00-000Z-wal')), false)
})

test('an empty folder and a 0-byte server.db on its own are still a first run', () => {
  for (const file of [false, true]) {
    const d = folder()
    if (file) fs.writeFileSync(at(d, 'server.db'), '')
    opens(d, (db) => assert.equal(lastRestore(db), undefined))
    assert.deepEqual(names(d, /corrupt|restoring/), [])
  }
})

test('a full disk is reported as a full disk; the damaged file stays where it was and the copy still counts', () => {
  const d = folder({ copy: true })
  damage(d)
  const full = /not enough free disk space to restore a copy of it \(\d+ MB needed, \d+ MB free\)/
  const was = disk.free
  disk.free = () => 1
  try { assert.throws(() => openDb(d), full) } finally { disk.free = was }
  patched('copyFileSync', () => { throw Object.assign(new Error('write'), { code: 'ENOSPC' }) }, () => assert.throws(() => openDb(d), full)) // it filled up while copying
  assert.deepEqual(names(d, /^server\.db/), ['server.db'])
  assert.deepEqual(fs.readFileSync(at(d, 'server.db')), BAD)
  opens(d, (db) => assert.equal(kvGet(db, 'owner'), 'me'))
})

test('the newest copy is told by its name: a data folder copied without its file dates still restores the right one', () => {
  const d = folder({ copy: true })
  const older = 'server-pre-v4-2026-08-01T08-10-00-000Z.db', newer = 'server-auto-2026-12-26T08-10-00-000Z.db'
  const from = at(d, 'backups', fs.readdirSync(at(d, 'backups'))[0]!)
  fs.copyFileSync(from, at(d, 'backups', older))
  fs.renameSync(from, at(d, 'backups', newer))
  fs.utimesSync(at(d, 'backups', newer), 1, 1) // the older copy was written last
  damage(d)
  opens(d, (db) => assert.deepEqual([lastRestore(db)!.backup, lastRestore(db)!.backupAt], [newer, Date.parse('2026-12-26T08:10:00Z')]))
})

test('a restore is on record until it is confirmed, and moves the update counter past what clients saw', () => {
  const d = folder({ copy: true })
  const copy = 'server-auto-2026-01-02T03-04-05-000Z.db'
  const age = new Date('2026-01-02T03:04:05Z')
  fs.renameSync(at(d, 'backups', fs.readdirSync(at(d, 'backups'))[0]!), at(d, 'backups', copy))
  fs.chmodSync(at(d, 'backups', copy), 0o400) // a read-only copy must still give a database that can be written
  damage(d)
  opens(d, (db) => assert.ok(Number(kvGet(db, 'updatedSeqMark')) >= 1_000_000))
  opens(d, (db) => {
    const r = lastRestore(db)!
    assert.deepEqual([r.backup, r.backupAt, r.kept], [copy, age.getTime(), at(d, aside(d)[0]!)])
    assert.ok(Date.now() - r.at < 60_000)
    clearRestore(db)
  })
  opens(d, (db) => assert.equal(lastRestore(db), undefined))
})

test('the damaged -wal is kept with its file, and the damaged database is not left open', () => {
  const d = folder({ copy: true })
  // Page 1 is fine, the schema tree is not: SQLite has the file and its -wal open when it finds the damage.
  const fd = fs.openSync(at(d, 'server.db'), 'r+')
  fs.writeSync(fd, Buffer.alloc(3900, 0xff), 0, 3900, 108)
  fs.closeSync(fd)
  fs.writeFileSync(at(d, 'server.db-wal'), 'old wal')
  opens(d, (db) => {
    assert.equal(kvGet(db, 'owner'), 'me')
    assert.equal(fs.readFileSync(`${lastRestore(db)!.kept}-wal`, 'utf8'), 'old wal')
    if (!fs.existsSync('/proc/self/fd')) return // Linux only
    const held = fs.readdirSync('/proc/self/fd').flatMap((n) => { try { return [fs.readlinkSync(`/proc/self/fd/${n}`)] } catch { return [] } })
    assert.deepEqual(held.filter((f) => f.startsWith(at(d, 'server.db.corrupt-'))), [])
  })
})
