// BOATHOUSE_REQUIRE_DATA and BOATHOUSE_DB_CORRUPT=stop: the start ends with a plain message and every file as it was. db-damaged.test.ts pins what happens without them.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { serverDir } from './datalock.helper.js'
import { backupDb, kvGet, kvSet, MIGRATIONS, openDb, type OpenRules } from './db.js'

const none = { colls: [], schema: [] }
const start = (d: string, rules: OpenRules, build?: string) => openDb(d, none, build, rules)
const made: string[] = []
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) })
function folder({ copy = false } = {}): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-rules-'))
  made.push(d)
  if (copy) { const db = openDb(d); kvSet(db, 'owner', 'me'); backupDb(db, d, 'auto'); db.close() }
  return d
}
/** Every file's content, the -shm aside: it is scratch memory SQLite makes anew. */
const files = (d: string) => Object.fromEntries((fs.readdirSync(d, { recursive: true }) as string[]).filter((f) => !f.endsWith('-shm') && fs.statSync(path.join(d, f)).isFile()).sort().map((f) => [f, fs.readFileSync(path.join(d, f)).toString('base64')]))
/** One message for the owner's log: one line, says the server did not start, and that this was asked for. */
const plain = (...parts: RegExp[]) => (e: Error) => e.message.startsWith('Tabs did not start: ') && !e.message.includes('\n') && parts.every((p) => p.test(e.message))

test('required: a folder without a database stops the start and stays empty, also when a copy could be put in place', () => {
  const empty = folder(), zero = folder(), copy = folder({ copy: true })
  fs.writeFileSync(path.join(zero, 'server.db'), '')
  fs.rmSync(path.join(copy, 'server.db'))
  for (const d of [empty, zero, copy]) {
    const was = files(d)
    assert.throws(() => start(d, { required: true }), plain(/there is no database in /, /BOATHOUSE_REQUIRE_DATA=1/, /its disk is mounted/), d)
    assert.deepEqual(files(d), was)
  }
  assert.throws(() => start(copy, { required: true }), plain(/The newest copy is .*backups\/server-auto-.*\.db/))
  const ok = folder({ copy: true })
  const db = start(ok, { required: true })
  assert.equal(kvGet(db, 'owner'), 'me', 'a folder with its database starts')
  db.close()
})

test('stop: a damaged database stays exactly as it is, with its copy beside it, on every start', () => {
  for (const damage of [
    (f: string) => fs.writeFileSync(f, Buffer.alloc(8192, 0xab)), // not a database at all
    (f: string) => { const b = fs.readFileSync(f); b.fill(0xab, 4096, 8192); fs.writeFileSync(f, b) }, // one page
    (f: string) => fs.truncateSync(f, Math.floor(fs.statSync(f).size / 2)),
  ]) {
    const d = folder({ copy: true })
    damage(path.join(d, 'server.db'))
    const was = files(d)
    for (let i = 1; i <= 2; i++) {
      assert.throws(() => start(d, { stopOnDamage: true }), plain(/its database is damaged/, /BOATHOUSE_DB_CORRUPT=stop/, /No file was moved or replaced/, /The newest copy is /), `start ${i}`)
      assert.deepEqual(files(d), was, `start ${i}`)
    }
  }
})

test('stop: a missing database is not taken from a copy either; a folder that never had one is still a first run', () => {
  const d = folder({ copy: true })
  fs.rmSync(path.join(d, 'server.db'))
  const was = files(d)
  assert.throws(() => start(d, { stopOnDamage: true }), plain(/there is no database in /, /BOATHOUSE_DB_CORRUPT=stop/))
  assert.deepEqual(files(d), was)
  start(folder(), { stopOnDamage: true }).close()
})

test('stop: damage in a page nothing reads at the start is found too, before anything is written', () => {
  const d = folder()
  const db = openDb(d)
  const put = db.prepare('INSERT INTO messages(session_id, data) VALUES(?, ?)')
  for (let i = 0; i < 400; i++) put.run('s', JSON.stringify({ role: 'user', content: 'x'.repeat(500) }))
  const { rootpage } = db.prepare("SELECT rootpage FROM sqlite_master WHERE name='messages'").get() as { rootpage: number }
  db.close()
  const f = path.join(d, 'server.db'), b = fs.readFileSync(f), size = b.readUInt16BE(16)
  b.fill(0, (rootpage - 1) * size, rootpage * size)
  fs.writeFileSync(f, b)
  const was = files(d)
  assert.throws(() => start(d, { stopOnDamage: true }), plain(/its database is damaged/))
  assert.deepEqual(files(d), was)
  openDb(d).close() // without the setting it opens, as before
})

/** One wrong letter in a key of an index (the only place `marker` is without its value). Every page still reads fine, so only a full check sees it. */
function damageIndex(f: string): void {
  const b = fs.readFileSync(f)
  let hits = 0
  for (let i = -1; (i = b.indexOf('marker', i + 1)) >= 0; ) if (b.toString('latin1', i + 6, i + 11) !== 'VALUE') { b[i + 5] = 's'.charCodeAt(0); hits++ }
  assert.ok(hits > 0, 'the premise')
  fs.writeFileSync(f, b)
}

for (const [what, schema] of [['the first start of a new build', MIGRATIONS.length], ['a schema step', MIGRATIONS.length - 1]] as const) {
  test(`stop: the copy before ${what} is checked in full, and damage only that check sees ends the start before anything changes`, () => {
    const d = folder(), f = path.join(d, 'server.db'), backups = () => (fs.existsSync(path.join(d, 'backups')) ? fs.readdirSync(path.join(d, 'backups')) : [])
    let db = start(d, {}, 'A')
    kvSet(db, 'marker', 'VALUE')
    db.pragma(`user_version = ${schema}`)
    db.close()
    const stop = { required: true, stopOnDamage: true }
    damageIndex(f)
    if (schema === MIGRATIONS.length) start(d, stop, 'A').close() // the build that wrote it goes on: nothing is about to change its data
    const was = files(d)
    for (let i = 1; i <= 2; i++) {
      assert.throws(() => start(d, stop, 'B'), plain(/its database is damaged \(.*index/, /BOATHOUSE_DB_CORRUPT=stop/), `start ${i}`)
      assert.deepEqual(files(d), was, `start ${i}`)
    }
    db = start(d, {}, 'B') // without the setting it starts, as before
    assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length)
    db.close()
    assert.equal(backups().length, schema === MIGRATIONS.length ? 0 : 1)
  })
}

test('stop: a copy that fails for another reason is no reason to stop', () => {
  const d = folder()
  start(d, {}, 'A').close()
  fs.writeFileSync(path.join(d, 'backups'), 'not a folder')
  start(d, { required: true, stopOnDamage: true }, 'B').close()
})

test('stop: a server that was killed leaves a -wal; it starts, and nothing in the -wal is lost', () => {
  const d = folder()
  const code = `import { openDb, kvSet } from './src/db.ts'; const db = openDb(${JSON.stringify(d)}); kvSet(db, 'owner', 'late'); process.kill(process.pid, 'SIGKILL')`
  spawnSync('node', ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: serverDir })
  assert.ok(fs.statSync(path.join(d, 'server.db-wal')).size > 0, 'the premise')
  const db = start(d, { required: true, stopOnDamage: true })
  assert.equal(kvGet(db, 'owner'), 'late')
  db.close()
})

test('stop: the -wal beside a damaged file is still there afterwards', () => {
  const d = folder()
  const code = `import { openDb, kvSet } from './src/db.ts'; const db = openDb(${JSON.stringify(d)}); db.pragma('wal_checkpoint(TRUNCATE)'); kvSet(db, 'owner', 'late'); process.kill(process.pid, 'SIGKILL')`
  spawnSync('node', ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: serverDir })
  const f = path.join(d, 'server.db'), b = fs.readFileSync(f)
  b.fill(0xab, 4096)
  fs.writeFileSync(f, b)
  const was = files(d)
  assert.ok(was['server.db-wal'])
  assert.throws(() => start(d, { stopOnDamage: true }), plain(/its database is damaged/))
  assert.deepEqual(files(d), was)
})
