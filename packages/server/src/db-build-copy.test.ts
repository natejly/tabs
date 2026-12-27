// The copy made at the first start of a new build, before it changes anything.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import Database from 'better-sqlite3'
import { resolveDataRoot } from '@boathouse/protocol/dataroot'
import { loadConfig } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { kvGet, kvSet, lastRestore, MIGRATIONS, openDb, startDbBackups, type DB } from './db.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude } from './testutil.js'
import { disk } from './uploads/blobs.js'
import { GB, MB } from './uploads/limits.js'

const made: string[] = []
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) })
const folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-build-')); made.push(d); return d }
const start = (d: string, build?: string, extra: { colls: string[]; schema: string[] } = { colls: [], schema: [] }) => openDb(d, extra, build)
/** One start and stop of a build that writes `row`, as a plugin migration would. */
const ran = (d: string, build: string | undefined, row: string) => { const db = start(d, build); kvSet(db, 'row', row); db.close() }
const copies = (d: string) => (fs.existsSync(path.join(d, 'backups')) ? fs.readdirSync(path.join(d, 'backups')).sort() : [])
const inCopy = <T>(d: string, n: string, f: (db: DB) => T): T => { const db = new Database(path.join(d, 'backups', n), { readonly: true }); try { return f(db) } finally { db.close() } }
const row = (d: string, n: string) => inCopy(d, n, (db) => kvGet(db, 'row'))
const short = (n: string) => n.replace(/-\d{4}-\d\d-\d\dT.*$/, '')
const nameAt = (tag: string, daysAgo: number) => `server-${tag}-${new Date(Date.now() - daysAgo * 24 * 3600_000).toISOString().replace(/[:.]/g, '-')}.db`
/** What the log said while `f` ran, warnings and errors only. */
function said(f: () => void): string[] {
  const { warn, error } = console, out: string[] = []
  console.warn = console.error = (l: string) => void out.push((JSON.parse(l) as { msg: string }).msg)
  try { f() } finally { Object.assign(console, { warn, error }) }
  return out
}
const lowDisk = (free: number, f: () => void) => { const was = disk.free; disk.free = () => free; try { f() } finally { disk.free = was } }

test('a server of a new build: one copy, from before its plugins rewrite the data, and none at its next start', async () => {
  const d = folder(), env = { ...process.env }
  const boot = async (commit: string, to: string): Promise<Ctx> => {
    Object.assign(process.env, { TABS_BUILD_VERSION: '0.2.0', TABS_BUILD_COMMIT: commit })
    const rewrites: PluginManifest = { id: 'rewrites', name: 'Rewrites', icon: 'terminal', version: '1.0.0', description: '', tools: [], hot: [], outbound: [], defaultEnabled: false, migrate: (c) => kvSet(c.db, 'row', to) }
    const c = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, d), plugins: [rewrites], slotDefaults: { retrieval: 'keyword' } as never })
    await recover(c)
    return c
  }
  const stop = async (c: Ctx) => { c.tasks.stop(); await c.plugins.stop(); c.scheduler.stop(); c.db.close() }
  try {
    await stop(await boot('aaaaaaaaaaaa', 'written by A'))
    assert.deepEqual(copies(d), [], 'a first run has nothing to copy')
    for (let i = 0; i < 2; i++) {
      const c = await boot('bbbbbbbbbbbb', 'rewritten by B')
      assert.equal(kvGet(c.db, 'row'), 'rewritten by B')
      await stop(c)
      assert.deepEqual(copies(d).map(short), ['server-pre-build-0.2.0-aaaaaaaaa-to-0.2.0-bbbbbbbbb'], `start ${i + 1}`)
    }
    assert.equal(row(d, copies(d)[0]!), 'written by A')
  } finally { for (const k of ['TABS_BUILD_VERSION', 'TABS_BUILD_COMMIT']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k] } }
})

test('the copy is made before anything else, and the splash and the installer can see it is being made', () => {
  const d = folder()
  ran(d, 'A', '1')
  const progress = path.join(d, 'upgrade-progress.json'), during: boolean[] = [], { prepare } = Database.prototype
  Database.prototype.prepare = function (this: DB, sql: string) { if (sql.startsWith('VACUUM')) during.push(fs.existsSync(progress)); return prepare.call(this, sql) } as typeof prepare
  try { start(d, 'B', { colls: ['newthings'], schema: ['CREATE TABLE IF NOT EXISTS newer(x)'] }).close() } finally { Database.prototype.prepare = prepare }
  assert.deepEqual([during, fs.existsSync(progress)], [[true], false])
  const has = (db: DB) => (db.prepare("SELECT name FROM sqlite_master WHERE name IN ('newer','newthings')").all() as { name: string }[]).length
  assert.equal(inCopy(d, copies(d)[0]!, has), 0)
})

test('data from before builds were saved gets one copy too; a run from source gets none', () => {
  const d = folder()
  ran(d, undefined, 'old')
  ran(d, undefined, 'source')
  assert.deepEqual(copies(d), [])
  ran(d, 'B', 'new')
  ran(d, undefined, 'source')
  ran(d, 'B', 'new')
  assert.deepEqual(copies(d).map(short), ['server-pre-build-unknown-to-B'])
  assert.equal(row(d, copies(d)[0]!), 'source')
})

test('an update that is taken back and tried again uses one place, not three', () => {
  const d = folder()
  for (const b of ['A', 'B', 'A', 'B', 'A', 'C']) ran(d, b, b)
  assert.deepEqual(copies(d).map(short), ['server-pre-build-A-to-B', 'server-pre-build-A-to-C'])
})

test('a build that cannot start makes its copy once', () => {
  const d = folder()
  ran(d, 'A', '1')
  for (let i = 0; i < 4; i++) assert.throws(() => start(d, 'B', { colls: [], schema: ['this is not SQL'] }), /syntax error/)
  assert.deepEqual(copies(d).map(short), ['server-pre-build-A-to-B'])
})

test('the newest three are kept, and no daily or schema copy goes for them', async () => {
  const d = folder()
  ran(d, 'A', 'A')
  const others = [...[7, 6, 5, 4, 3, 2, 1].map((n) => nameAt('auto', n)), ...[30, 20, 10].map((n) => nameAt('pre-v4', n))].sort()
  fs.mkdirSync(path.join(d, 'backups'))
  for (const n of others) fs.copyFileSync(path.join(d, 'server.db'), path.join(d, 'backups', n))
  for (const b of ['B', 'C', 'D', 'E']) ran(d, b, b)
  const kept = ['server-pre-build-B-to-C', 'server-pre-build-C-to-D', 'server-pre-build-D-to-E']
  assert.deepEqual(copies(d).filter((n) => !others.includes(n)).map(short), kept)
  assert.deepEqual(others.filter((n) => !copies(d).includes(n)), [])
  const db = start(d, 'E'), stop = startDbBackups(db, d)
  stop(); await stop.ready
  db.close()
  assert.deepEqual(copies(d).filter((n) => n.includes('pre-build')).map(short), kept, 'nor the other way round')
})

test('too little disk space: no copy, the log says so, and Tabs starts', () => {
  const d = folder()
  ran(d, 'A', '1')
  let log: string[] = []
  lowDisk(2 * GB, () => { log = said(() => ran(d, 'B', '2')) }) // the copy would leave under 2 GB
  assert.deepEqual(copies(d), [])
  assert.equal(log.length, 1)
  assert.match(log[0]!, /not enough free disk space to copy the database before Tabs B changes it, so Tabs starts without that copy: it takes 1 MB and 2048 MB must stay free, but only 2048 MB is free\. There is no older copy either\./)
  ran(d, 'B', '3')
  assert.deepEqual(copies(d), [], 'by now B has changed the data: a copy would not be from before it')

  lowDisk(2 * GB + 5 * MB, () => ran(d, 'C', '4'))
  assert.deepEqual(copies(d).map(short), ['server-pre-build-B-to-C'])
  lowDisk(1, () => { log = said(() => ran(d, 'D', '5')) })
  assert.ok(log[0]!.includes(`only 0 MB is free. The newest copy is backups/${copies(d)[0]}.`), log[0])
})

test('a copy that fails is no reason not to start', () => {
  const d = folder()
  ran(d, 'A', '1')
  fs.writeFileSync(path.join(d, 'backups'), 'not a folder')
  const log = said(() => ran(d, 'B', '2'))
  assert.match(log.join('\n'), /could not copy the database before Tabs B changes it, so Tabs starts without that copy/)
  const db = start(d, 'B')
  assert.equal(kvGet(db, 'row'), '2')
  db.close()
})

test('a schema step has its own copy, and one is enough', () => {
  const d = folder()
  ran(d, 'A', '1')
  let db = start(d, 'A')
  db.pragma(`user_version = ${MIGRATIONS.length - 1}`)
  db.close()
  for (let i = 0; i < 2; i++) ran(d, 'B', '2')
  assert.deepEqual(copies(d).map(short), [`server-pre-v${MIGRATIONS.length}`])

  db = start(d, 'B')
  db.pragma(`user_version = ${MIGRATIONS.length + 1}`)
  db.close()
  assert.throws(() => start(d, 'C'), /newer than this app/)
  assert.equal(copies(d).length, 1, 'an app that refuses the data does not copy it')
})

for (const [how, spoil] of Object.entries({ missing: (f: string) => fs.rmSync(f), damaged: (f: string) => fs.writeFileSync(f, Buffer.alloc(8192, 0xab)) })) {
  test(`a new build that finds the database ${how}: what it restores is a copy already, so it makes no other`, () => {
    const d = folder()
    ran(d, 'A', 'A')
    ran(d, 'B', 'B')
    const [only] = copies(d)
    spoil(path.join(d, 'server.db'))
    for (let i = 0; i < 2; i++) {
      const db = start(d, 'C')
      assert.deepEqual([lastRestore(db)!.backup, kvGet(db, 'row')], [only, 'A'])
      db.close()
      assert.deepEqual(copies(d), [only])
    }
  })
}

/** The steps in docs/shipping.md (Rollback) for going back to `copy`. */
function goBack(d: string, copy: string): void {
  const out = folder(), at = (n: string) => n.slice(short(n).length)
  for (const n of fs.readdirSync(d)) if (/^server\.db(-wal|-shm)?$/.test(n)) fs.renameSync(path.join(d, n), path.join(out, n))
  for (const n of copies(d)) if (at(n) > at(copy)) fs.renameSync(path.join(d, 'backups', n), path.join(out, n))
  fs.writeFileSync(path.join(d, 'server.db'), '')
}

test('the way back in docs/shipping.md: with the newer copies gone, the older build gets its data back', async () => {
  const d = folder()
  ran(d, 'A', 'written by A')
  let db = start(d, 'B')
  kvSet(db, 'row', 'rewritten by B')
  const stop = startDbBackups(db, d)
  stop(); await stop.ready
  db.close()
  const [auto, before] = copies(d)
  assert.deepEqual([short(auto!), short(before!)], ['server-auto', 'server-pre-build-A-to-B'])

  // The newest copy is the one a damaged database gets, whatever its kind.
  fs.writeFileSync(path.join(d, 'server.db'), Buffer.alloc(8192, 0xab))
  db = start(d, 'B')
  assert.deepEqual([lastRestore(db)!.backup, kvGet(db, 'row')], [auto, 'rewritten by B'])
  db.close()

  goBack(d, before!)
  db = start(d, 'A')
  assert.deepEqual([lastRestore(db)!.backup, kvGet(db, 'row')], [before, 'written by A'])
  db.close()
  ran(d, 'B', 'rewritten by B')
  assert.deepEqual(copies(d).map(short), ['server-pre-build-A-to-B', 'server-pre-build-A-to-B'], 'B is new again to the data it was taken from')
})

test('the way back stays in the folder in use, also when the other one holds a database', () => {
  const home = folder(), used = path.join(home, '.grokbot-clone'), stray = path.join(home, '.boathouse')
  for (const d of [used, stray]) fs.mkdirSync(d)
  ran(used, 'A', 'written by A')
  ran(used, 'B', 'rewritten by B')
  ran(stray, 'B', 'stray')
  assert.equal(resolveDataRoot({}, home), used)
  goBack(used, copies(used)[0]!)
  const d = resolveDataRoot({}, home), db = start(d, 'A')
  assert.deepEqual([d, kvGet(db, 'row')], [used, 'written by A'])
  db.close()
})
