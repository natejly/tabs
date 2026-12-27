// The daily copies: each is checked before it counts, and nothing older goes away unless the new one is good.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import Database from 'better-sqlite3'
import { kvGet, kvSet, lastBackupProblem, lastRestore, openDb, startDbBackups, type DB } from './db.js'
import { runWorker } from './uploads/extract.js'

const DAY = 24 * 3600_000
const made: string[] = []
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) })
const copies = (d: string) => fs.readdirSync(path.join(d, 'backups')).sort()
const nameAt = (t: number) => `server-auto-${new Date(t).toISOString().replace(/[:.]/g, '-')}.db`
/** One run of the daily job. `everyMs: 0`: a copy is due. */
const run = async (db: DB, d: string, everyMs = 0) => { const stop = startDbBackups(db, d, { everyMs }); stop(); await stop.ready }

/** A data folder with a few hundred pages in it and one good copy per age (in days), oldest first. */
async function folder(ages: number[]): Promise<{ d: string; good: string[] }> {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-copies-'))
  made.push(d)
  const db = openDb(d)
  const add = db.prepare("INSERT INTO entries(entry_id,agent_id,session_id,seq,updated_seq,kind,data) VALUES(?,'a','s',?,?,'note',?)")
  db.transaction(() => { for (let i = 0; i < 2000; i++) add.run(`e${i}`, i, i, JSON.stringify({ body: { text: 'x'.repeat(500) } })) })()
  kvSet(db, 'marker', 'VALUE') // for damageIndex
  await run(db, d)
  db.close()
  const [first] = copies(d), dir = path.join(d, 'backups')
  const good = ages.map((a) => nameAt(Date.now() - a * DAY))
  for (const n of good) fs.copyFileSync(path.join(dir, first!), path.join(dir, n))
  fs.rmSync(path.join(dir, first!))
  return { d, good: good.sort() }
}
/** Overwrites one page in the middle of a closed database. */
function damage(file: string): void {
  const fd = fs.openSync(file, 'r+'), page = Math.floor(fs.fstatSync(fd).size / 4096 / 2)
  fs.writeSync(fd, Buffer.alloc(4096, 0xab), 0, 4096, page * 4096)
  fs.closeSync(fd)
}
/** One wrong letter in a key of an index (the only place `marker` is without its value). Every page still reads fine, so quick_check passes it. */
function damageIndex(file: string): void {
  const b = fs.readFileSync(file)
  let hits = 0
  for (let i = -1; (i = b.indexOf('marker', i + 1)) >= 0; ) if (b.toString('latin1', i + 6, i + 11) !== 'VALUE') { b[i + 5] = 's'.charCodeAt(0); hits++ }
  fs.writeFileSync(file, b)
  const db = new Database(file, { readonly: true })
  assert.deepEqual([hits > 0, db.pragma('quick_check', { simple: true }), db.pragma('integrity_check', { simple: true }) === 'ok'], [true, 'ok', false])
  db.close()
}

test('damage in the middle of the database: eight runs keep all seven good copies and one failed one', async () => {
  const { d, good } = await folder([7, 6, 5, 4, 3, 2, 1])
  damage(path.join(d, 'server.db'))
  let db = openDb(d) // it still opens: nothing else would notice
  const onThisThread: string[] = [], pragma = Database.prototype.pragma
  Database.prototype.pragma = function (this: DB, ...a: Parameters<typeof pragma>) { onThisThread.push(a[0]); return pragma.apply(this, a) } as typeof pragma
  try { for (let i = 0; i < 8; i++) await run(db, d) } finally { Database.prototype.pragma = pragma }
  assert.deepEqual(onThisThread, [], 'the check does not hold up the server')
  const now = copies(d)
  assert.deepEqual(now.slice(0, 7), good)
  assert.equal(now.length, 8, 'only the last failed copy, and nothing half-written')
  assert.match(now[7]!, /^server-auto-.*\.bad$/)
  const p = lastBackupProblem(db)!
  assert.deepEqual([p.damaged, p.backup], [true, good[6]])
  assert.match(p.error, /page \d+/)
  db.close()

  db = openDb(d)
  assert.equal(lastBackupProblem(db)?.damaged, true, 'a restart does not forget it')
  db.close()

  // What the owner is told to do.
  fs.renameSync(path.join(d, 'server.db'), path.join(d, 'moved.db'))
  db = openDb(d)
  assert.deepEqual([lastRestore(db)!.backup, lastBackupProblem(db)], [good[6], undefined])
  await run(db, d)
  assert.equal(copies(d).filter((n) => n.endsWith('.db')).length, 7)
  assert.ok(!copies(d).includes(good[0]!), 'a good copy rotates as before')
  db.close()
})

test('the copy named as good is one that passes: older copies were never checked', async () => {
  const { d, good } = await folder([3, 2, 1])
  damage(path.join(d, 'server.db'))
  damage(path.join(d, 'backups', good[2]!))
  fs.writeFileSync(path.join(d, 'backups', good[1]!), '')
  const db = openDb(d)
  await run(db, d)
  assert.equal(lastBackupProblem(db)!.backup, good[0])
  db.close()
})

test('an index that no longer matches its table: the copy fails, as it would in a restore', async () => {
  const { d, good } = await folder([7, 6, 5, 4, 3, 2, 1])
  damageIndex(path.join(d, 'server.db'))
  let db = openDb(d)
  for (let i = 0; i < 8; i++) await run(db, d)
  assert.deepEqual(copies(d).filter((n) => n.endsWith('.db')), good)
  const p = lastBackupProblem(db)!
  assert.deepEqual([p.damaged, p.backup], [true, good[6]])
  db.close()
  fs.rmSync(path.join(d, 'server.db'))
  db = openDb(d)
  assert.equal(lastRestore(db)!.backup, good[6])
  db.close()
})

test('the copy named as good is the one a restore uses', async () => {
  const { d, good } = await folder([30, 2, 1])
  damage(path.join(d, 'server.db'))
  for (const n of good.slice(1)) damageIndex(path.join(d, 'backups', n))
  let db = openDb(d)
  await run(db, d)
  assert.equal(lastBackupProblem(db)!.backup, good[0])
  db.close()
  fs.rmSync(path.join(d, 'server.db'))
  db = openDb(d)
  assert.equal(lastRestore(db)!.backup, good[0])
  db.close()
})

test('the copy before a new build is checked too: a bad one does not count, and none goes for it', async () => {
  const { d } = await folder([1])
  const dir = path.join(d, 'backups'), [good] = copies(d)
  const older = ['A-to-B', 'B-to-C', 'C-to-D'].map((n, i) => `server-pre-build-${n}-2026-10-0${i + 1}T08-10-00-000Z.db`)
  for (const n of older) fs.copyFileSync(path.join(dir, good!), path.join(dir, n))
  damageIndex(path.join(d, 'server.db'))
  const db = openDb(d, undefined, 'E')
  db.close()
  assert.deepEqual(copies(d), [good, ...older], 'and nothing is left of it')
})

test('a copy that cannot be read is passed over, and none readable is not the same as none good', async () => {
  const { d, good } = await folder([3, 2, 1])
  damage(path.join(d, 'server.db'))
  const unreadable = (n: string) => { const f = path.join(d, 'backups', n); fs.rmSync(f); fs.mkdirSync(f) } // fails for root too, which chmod does not
  unreadable(good[2]!)
  let db = openDb(d)
  await run(db, d)
  let p = lastBackupProblem(db)!
  assert.deepEqual([p.damaged, p.backup, p.unchecked], [true, good[1], undefined])
  unreadable(good[1]!)
  damage(path.join(d, 'backups', good[0]!))
  await run(db, d)
  p = lastBackupProblem(db)!
  assert.deepEqual([p.damaged, p.backup, p.unchecked], [true, undefined, true])
  for (const n of good.slice(1)) fs.rmdirSync(path.join(d, 'backups', n))
  await run(db, d)
  p = lastBackupProblem(db)!
  assert.deepEqual([p.damaged, p.backup, p.unchecked], [true, undefined, undefined], 'every copy was read and none is good')
  db.close()
})

test('files being read do not hold up or fail the check', { timeout: 60_000 }, async () => {
  const { d, good } = await folder([1])
  const db = openDb(d), stop = new AbortController()
  const reads = [1, 2].map(() => runWorker(new URL('./uploads/fixtures/stuck.worker.mjs', import.meta.url), {}, 600_000, stop.signal).catch(() => {})) // both slots of the upload queue
  try { await run(db, d) } finally { stop.abort() }
  await Promise.all(reads)
  assert.deepEqual([copies(d).length, copies(d)[0], lastBackupProblem(db)], [2, good[0], undefined])
  db.close()
})

test('a run that cannot make the copy deletes nothing and is remembered until a good one', async () => {
  const { d, good } = await folder([8, 7, 6, 5, 4, 3, 2, 1]) // one more than is kept
  const db = openDb(d), backup = db.backup
  db.backup = async (to) => { fs.writeFileSync(to, 'half'); throw Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' }) }
  await run(db, d)
  assert.deepEqual(copies(d), good)
  const p = lastBackupProblem(db)!
  assert.deepEqual([p.error, p.damaged, p.backup], ['disk I/O error', false, good[7]])
  db.backup = backup
  await run(db, d)
  assert.equal(lastBackupProblem(db), undefined)
  assert.equal(copies(d).length, 7)
  db.close()
})

test('a copy dated a year ahead does not stop new ones, push real ones out or get restored', async () => {
  const { d, good } = await folder([7, 6, 5, 4, 3, 2])
  const ahead = nameAt(Date.now() + 365 * DAY)
  fs.copyFileSync(path.join(d, 'backups', good[0]!), path.join(d, 'backups', ahead))
  let db = openDb(d)
  kvSet(db, 'owner', 'me')
  await run(db, d, DAY)
  const fresh = copies(d).find((n) => n !== ahead && !good.includes(n))!
  assert.ok(fresh, 'one was due')
  assert.deepEqual(copies(d), [...good, fresh], 'seven real copies; the wrong date is the one that goes')
  fs.copyFileSync(path.join(d, 'backups', good[0]!), path.join(d, 'backups', ahead))
  await run(db, d, DAY)
  assert.deepEqual(copies(d), [...good, fresh], 'and none is due an hour later')
  db.close()

  fs.renameSync(path.join(d, 'backups', good[0]!), path.join(d, 'backups', ahead))
  fs.rmSync(path.join(d, 'server.db'))
  db = openDb(d)
  assert.deepEqual([lastRestore(db)!.backup, kvGet(db, 'owner')], [fresh, 'me'])
  db.close()
})

test('a failed copy goes once it is older than the oldest good one', async () => {
  const { d, good } = await folder([1])
  const bad = (days: number) => nameAt(Date.now() - days * DAY).replace(/db$/, 'bad')
  const old = bad(8), recent = bad(6)
  for (const n of [old, recent]) fs.writeFileSync(path.join(d, 'backups', n), 'x')
  const db = openDb(d)
  await run(db, d, DAY)
  assert.deepEqual(copies(d).filter((n) => n.endsWith('.bad')), [recent])
  assert.ok(copies(d).includes(good[0]!))
  db.close()
})

test('the packaged app gets every worker file (one that is missing there means no daily copy)', () => {
  const src = import.meta.dirname, script = fs.readFileSync(path.join(src, '../../../scripts/stage-server.mjs'), 'utf8')
  const workers = (fs.readdirSync(src, { recursive: true }) as string[]).filter((n) => n.endsWith('.worker.ts')).map((n) => n.split(path.sep).join('/'))
  assert.ok(workers.includes('dbcheck.worker.ts'))
  for (const n of workers) assert.ok(script.includes(`'${path.posix.basename(n, '.ts')}': 'packages/server/src/${n}'`), n)
})
