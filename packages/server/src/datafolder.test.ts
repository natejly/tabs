import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { FOLDER_FILE, readFolderChoice, resolveDataRoot } from '@tabs/protocol/dataroot'
import { LOCK_FILE } from '@tabs/protocol/datalock'
import { askFolder, folderState, forgetFolder, isOwnData, startFolder, type StartOptions } from './datafolder.js'
import { folder } from './datalock.helper.js'
import { lockDataRoot } from './datalock.js'
import { kvGet, kvSet, MIGRATIONS, openDb, seqMark, skippedSeqs, type DB } from './db.js'
import { BUILTIN } from './plugins/builtin.js'
import { checkDeclarations } from './plugins/registry.js'
import { Transcript } from './transcript.js'
import { Hub } from './events.js'

const decl = checkDeclarations(BUILTIN)
const env = {}
function withDb<T>(root: string, fn: (db: DB) => T): T { const db = openDb(root, decl); try { return fn(db) } finally { db.close() } }
/** A data folder with a name in its database and `mark` as its newest stream position. */
function data(root: string, name: string, mark = 0): string {
  fs.mkdirSync(root, { recursive: true })
  withDb(root, (db) => { kvSet(db, 'owner', name); kvSet(db, 'updatedSeqMark', String(mark)) })
  return root
}
const owner = (root: string) => withDb(root, (db) => kvGet(db, 'owner'))
/** Every file and what is in it, without the lock's. */
const print = (root: string) => fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => !f.startsWith(LOCK_FILE) && fs.statSync(path.join(root, f)).isFile()).sort()
  .map((f) => `${f} ${crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex')}`)

function home(): { home: string; own: string; other: string; ask(to: string): Promise<void>; start(o?: StartOptions): ReturnType<typeof startFolder> } {
  const h = fs.realpathSync(folder())
  const own = data(path.join(h, '.boathouse'), 'current', 5000), other = data(path.join(h, 'Restored'), 'backup', 1000)
  return {
    home: h, own, other,
    ask: async (to) => { const from = resolveDataRoot(env, h), db = openDb(from, decl); try { await askFolder(from, db, to, { env, home: h }) } finally { db.close() } },
    start: (o) => startFolder(1, { env, home: h, waitMs: 0, ...o }),
  }
}
type Home = ReturnType<typeof home>
/** The whole switch, as a server that comes up does it. */
async function use(h: Home, to: string): Promise<void> {
  await h.ask(to)
  const s = (await h.start())!
  assert.equal(s.root, to)
  s.up(); s.lock.release()
}
const failure = (h: Home) => folderState(resolveDataRoot(env, h.home), { env, home: h.home }).failed

describe('switching', () => {
  test('nothing chosen, or a folder of the owner\'s own: the start is as it always was', async () => {
    const h = home()
    assert.equal(await h.start(), undefined)
    await h.ask(h.other)
    assert.equal(await h.start({ env: { TABS_DATA_ROOT: '/somewhere' } }), undefined)
    assert.equal(readFolderChoice(h.home).next?.root, h.other, 'and it still waits for a start it applies to')
  })

  test('there and back: only the server that came up decides, both folders are locked until then, and the data left behind does not change', async () => {
    const h = home(), was = print(h.own)
    await h.ask(h.other)
    assert.deepEqual(print(h.own), was)
    assert.equal(resolveDataRoot(env, h.home), h.own, 'asking changes nothing yet')
    const s = (await h.start())!
    assert.equal(s.root, h.other)
    assert.equal(resolveDataRoot(env, h.home), h.own)
    assert.ok((await lockDataRoot(h.own, 2, 0)).inUse, 'the folder to fall back on is kept')
    s.up()
    assert.equal(resolveDataRoot(env, h.home), h.other)
    const free = await lockDataRoot(h.own, 2, 0)
    assert.equal(free.inUse, undefined)
    free.release(); s.lock.release()
    assert.deepEqual(print(h.own), was)
    assert.equal(fs.statSync(path.join(h.home, FOLDER_FILE)).mode & 0o777, 0o600)
    assert.deepEqual(folderState(h.other, { env, home: h.home }), { root: h.other, fixed: false, earlier: [h.own] })

    const again = (await h.start())! // the next start stays there
    assert.equal(again.root, h.other)
    again.up(); again.lock.release()

    const left = owner(h.other)
    await use(h, h.own)
    assert.equal(resolveDataRoot(env, h.home), h.own)
    assert.equal(owner(h.own), 'current')
    assert.equal(left, 'backup')
    assert.deepEqual(folderState(h.own, { env, home: h.home }), { root: h.own, fixed: false, earlier: [h.other] })
  })

  test('a chosen folder is also found when the app passes on the home folder\'s name, and when it passes the chosen one', async () => {
    const h = home()
    await use(h, h.other)
    for (const root of [h.own, h.other]) {
      const s = (await h.start({ env: { TABS_DATA_ROOT: root } }))!
      assert.equal(s.root, h.other)
      s.lock.release()
      assert.equal(folderState(h.other, { env: { TABS_DATA_ROOT: root }, home: h.home }).fixed, false)
    }
  })

  test('the stream positions of both sides are passed over, so a client of either is told to load everything again', async () => {
    const h = home()
    await use(h, h.other)
    withDb(h.other, (db) => {
      assert.equal(seqMark(db), 1_005_000)
      assert.deepEqual(skippedSeqs(db), [[0, 1_005_000]])
      const tx = new Transcript(db, new Hub())
      const e = tx.add('a', 's', { kind: 'notice', text: 'x' })
      assert.deepEqual([4000, 5000, 1_005_000, e.updatedSeq, e.updatedSeq + 9].map((n) => tx.replay(n, 'a').truncated), [true, true, true, false, true])
    })
    await use(h, h.own)
    withDb(h.own, (db) => assert.ok(seqMark(db) > 2_000_000 && new Transcript(db, new Hub()).replay(1_005_001, 'a').truncated))
  })
})

describe('when it cannot be opened, the data used before is', () => {
  const stays = async (h: Home, why: RegExp) => {
    const s = await h.start() // undefined: nothing is chosen any more, so the start is as it always was
    if (s) {
      assert.equal(s.root, h.own)
      assert.equal(s.lock.inUse, undefined)
      s.up(); s.lock.release()
    }
    assert.equal(resolveDataRoot(env, h.home), h.own)
    assert.match(failure(h)!.why, why)
    assert.equal(failure(h)!.root, h.other)
    assert.equal(readFolderChoice(h.home).next, undefined, 'it is not tried again and again')
    assert.equal(owner(h.own), 'current')
    assert.equal(await h.start(), undefined)
  }

  test('its database got damaged after the check', async () => {
    const h = home(), was = print(h.own)
    await h.ask(h.other)
    fs.writeFileSync(path.join(h.other, 'server.db'), 'junk '.repeat(4000))
    await stays(h, /^its database is damaged and there is no usable copy to restore\. The damaged file is kept at [^ ]+$/)
    assert.deepEqual(print(h.own), was)
  })
  test('it is gone', async () => {
    const h = home()
    await h.ask(h.other)
    fs.renameSync(h.other, `${h.other} moved`)
    await stays(h, /no Tabs data in it now.*drive/)
  })
  test('the start died while it was opening it: a crash, a power cut', async () => {
    const h = home()
    await h.ask(h.other)
    const s = (await h.start())!
    s.lock.release() // the process ends here
    assert.equal(readFolderChoice(h.home).trying, true)
    await stays(h, /stopped before/)
  })
  test('the rest of the start failed on it', async () => {
    const h = home()
    await h.ask(h.other)
    const s = (await h.start())!
    assert.equal(s.failed(new Error('a plugin threw')), true)
    s.lock.release()
    await stays(h, /^a plugin threw$/)
  })
  test('another server has it open', async () => {
    const h = home()
    await h.ask(h.other)
    const l = await lockDataRoot(h.other, 2, 0)
    await stays(h, /another Tabs server/)
    l.release()
  })
  test('asking again, or reading the message, clears it', async () => {
    const h = home()
    await h.ask(h.other)
    const s = (await h.start())!
    s.failed(new Error('x')); s.lock.release()
    await h.ask(h.other)
    assert.equal(failure(h), undefined)
    forgetFolder('next', { home: h.home })
    assert.deepEqual(readFolderChoice(h.home), {})
    assert.ok(!fs.existsSync(path.join(h.home, FOLDER_FILE)), 'nothing left to say')
  })

  test('a folder in use for a while: gone, or damaged beyond repair', async () => {
    for (const [broken, why] of [[(d: string) => fs.renameSync(d, `${d} moved`), /no Tabs data in it now/], [(d: string) => fs.writeFileSync(path.join(d, 'server.db'), 'junk '.repeat(4000)), /^its database is damaged/]] as const) {
      const h = home()
      await use(h, h.other)
      broken(h.other)
      const s = (await h.start())!
      assert.equal(s.root, h.own)
      s.lock.release()
      assert.equal(resolveDataRoot(env, h.home), h.own)
      assert.match(failure(h)!.why, why)
      assert.equal(owner(h.own), 'current')
    }
  })
  test('a server that is set to stop on missing or damaged data stops, with every file as it was, and does not open the earlier data', async () => {
    const h = home(), stop = { env: { TABS_REQUIRE_DATA: '1', TABS_DB_CORRUPT: 'stop' } }, db = path.join(h.other, 'server.db')
    await use(h, h.other)
    fs.mkdirSync(path.join(h.other, 'backups'), { recursive: true })
    fs.copyFileSync(db, path.join(h.other, 'backups', 'server-2026-12-20T10-00-00-000Z.db')) // without the setting this copy would be put in place
    fs.writeFileSync(db, 'junk '.repeat(4000))
    const was = [print(h.other), print(h.own), readFolderChoice(h.home)]
    await assert.rejects(h.start(stop), /^Error: Tabs did not start: its database is damaged .*TABS_DB_CORRUPT=stop/)
    assert.deepEqual([print(h.other), print(h.own), readFolderChoice(h.home)], was)
    fs.renameSync(h.other, `${h.other} moved`)
    await assert.rejects(h.start(stop), /^Error: Tabs did not start: its data folder is .*Restored, but there is no Tabs data in it now\. If it is on another drive, that drive may not be connected\.$/)
    fs.renameSync(`${h.other} moved`, h.other)
    await assert.rejects(h.start({ env: { TABS_DB_CORRUPT: 'stpo' } }), /TABS_DB_CORRUPT cannot be "stpo"/, 'a setting with a typo is not taken for a folder that cannot be opened')
    assert.deepEqual(readFolderChoice(h.home), was[2])

    fs.copyFileSync(path.join(h.other, 'backups', 'server-2026-12-20T10-00-00-000Z.db'), db)
    const s = (await h.start(stop))!
    assert.equal(s.root, h.other)
    s.lock.release()
  })
  test('a drive that connects a moment later is waited for', async () => {
    const h = home()
    await use(h, h.other)
    fs.renameSync(h.other, `${h.other} away`)
    setTimeout(() => fs.renameSync(`${h.other} away`, h.other), 400)
    const s = (await h.start({ waitMs: 5000 }))!
    assert.equal(s.root, h.other)
    s.lock.release()
  })
  test('with no earlier data left it says so, rather than start empty', async () => {
    const h = home()
    await use(h, h.other)
    fs.renameSync(h.other, `${h.other} away`)
    fs.renameSync(h.own, `${h.own} away`)
    const was = readFolderChoice(h.home)
    await assert.rejects(h.start(), /^Error: Tabs did not start: its data folder is .*Restored, but there is no Tabs data in it now.*Connect the drive and start Tabs again/)
    assert.deepEqual(readFolderChoice(h.home), was)
    assert.ok(!fs.existsSync(h.own))
  })
  test('two that both fail are each tried once', async () => {
    const h = home(), third = data(path.join(h.home, 'Third'), 'third')
    await use(h, h.other)
    await use(h, third)
    const opened: string[] = []
    const s = (await h.start({ open: (d) => { opened.push(d); if (d !== h.own) throw new Error('no') } }))!
    assert.deepEqual(opened, [third, h.other, h.own])
    assert.equal(s.root, h.own)
    assert.deepEqual([failure(h)!.root, failure(h)!.why], [third, 'no'], 'the owner reads about the one that was in use')
    s.lock.release()
  })
  test('the chosen folder stays chosen when the earlier data cannot be opened either, and is used again once its drive is back', async () => {
    const h = home()
    await use(h, h.other)
    const was = readFolderChoice(h.home)
    fs.writeFileSync(path.join(h.own, 'server.db'), 'junk '.repeat(4000)) // what made the owner go to a backup
    fs.renameSync(h.other, `${h.other} away`)
    for (let i = 0; i < 2; i++) await assert.rejects(h.start(), /^Error: Tabs did not start: its data folder is .*Restored, but there is no Tabs data in it now\..*The earlier data could not be opened either: .*\.boathouse: its database is damaged.*Connect the drive and start Tabs again\.$/)
    assert.deepEqual(readFolderChoice(h.home), was)
    fs.renameSync(`${h.other} away`, h.other)
    const s = (await h.start())!
    assert.equal(s.root, h.other)
    s.up(); s.lock.release()
    assert.equal(owner(h.other), 'backup')
  })
  test('it also stays chosen when the rest of the start fails on the earlier data', async () => {
    const h = home()
    await use(h, h.other)
    const was = readFolderChoice(h.home)
    fs.renameSync(h.other, `${h.other} away`)
    const s = (await h.start())!
    assert.equal(s.root, h.own)
    assert.equal(s.failed(new Error('a plugin threw')), false, 'the error is the owner\'s to read')
    s.lock.release()
    assert.deepEqual(readFolderChoice(h.home), was)
  })
  test('a switch asked for while the folder in use is gone: neither a crash nor a failure of it loses that folder', async () => {
    const h = home(), third = data(path.join(h.home, 'Third'), 'third')
    await use(h, h.other)
    await h.ask(third)
    fs.renameSync(h.other, `${h.other} away`)
    const a = (await h.start())!
    assert.equal(a.root, third)
    a.lock.release() // cut off
    assert.deepEqual([readFolderChoice(h.home).root, readFolderChoice(h.home).trying], [h.other, true])
    const opened: string[] = []
    const b = (await h.start({ open: (d) => { opened.push(d); throw new Error('no') } }).catch((e: Error) => e)) as Error
    assert.deepEqual(opened, [h.own], 'the one that was cut off is not tried again')
    assert.match(b.message, /did not start/)
    assert.deepEqual([readFolderChoice(h.home).root, readFolderChoice(h.home).next], [h.other, undefined])
  })
})

test('what the data in use has to say reaches the start that opens the other data, and is gone once that is up', async () => {
  const h = home(), db = openDb(h.own, decl)
  try { await askFolder(h.own, db, h.other, { env, home: h.home }, { told: () => ({ devices: [{ id: 'd1', at: 5 }] }) }) } finally { db.close() }
  const s = (await h.start())!
  assert.deepEqual(s.told, { devices: [{ id: 'd1', at: 5 }] })
  s.up(); s.lock.release()
  assert.doesNotMatch(fs.readFileSync(path.join(h.home, FOLDER_FILE), 'utf8'), /d1/)
  const again = (await h.start())!
  assert.equal(again.told, undefined)
  again.lock.release()
})

test('only the owner\'s own data may claim what is outside it: also while it is being opened, never a copy opened beside it', async () => {
  const h = home(), copy = data(path.join(h.home, 'copy'), 'copy'), at = { env, home: h.home }
  assert.equal(isOwnData(h.own, at), true)
  assert.equal(isOwnData(h.other, at), false)
  assert.equal(isOwnData(copy, { env: { TABS_DATA_ROOT: copy }, home: h.home }), false)
  await h.ask(h.other)
  assert.equal(isOwnData(h.other, at), false, 'only asked for')
  const s = (await h.start())!
  assert.equal(isOwnData(h.other, at), true)
  assert.equal(isOwnData(copy, { env: { TABS_DATA_ROOT: copy }, home: h.home }), false)
  s.up(); s.lock.release()
  assert.deepEqual([isOwnData(h.other, at), isOwnData(h.own, at)], [true, false])
})

describe('what is refused before anything changes', () => {
  const no = async (h: Home, to: string, why: RegExp) => { await assert.rejects(h.ask(to), why); assert.deepEqual(readFolderChoice(h.home), {}) }
  test('the folder in use, one without data, a damaged one, one of a newer Tabs, one it may not write to', async () => {
    const h = home()
    await no(h, h.own, /already in use/)
    fs.symlinkSync(h.own, path.join(h.home, 'link'))
    await no(h, path.join(h.home, 'link'), /already in use/)
    fs.mkdirSync(path.join(h.home, 'empty'))
    await no(h, path.join(h.home, 'empty'), /no Tabs data/)
    withDb(h.other, (db) => db.pragma(`user_version = ${MIGRATIONS.length + 1}`))
    await no(h, h.other, /newer version of Tabs/)
    if (process.getuid?.() !== 0) {
      const ro = data(path.join(h.home, 'ro'), 'ro')
      fs.chmodSync(path.join(ro, 'server.db'), 0o400)
      await no(h, ro, /not allowed to write/)
    }
    const f = path.join(h.other, 'server.db'), b = fs.readFileSync(f)
    b.fill(0x5a, 4096, 12288)
    fs.writeFileSync(f, b)
    await no(h, h.other, /database is damaged/)
  })
  test('when the app that asked is gone by the time the check is over', async () => {
    const h = home(), db = openDb(h.own, decl), c = new AbortController(), asked = askFolder(h.own, db, h.other, { env, home: h.home }, { signal: c.signal })
    c.abort()
    try { await assert.rejects(asked, /Nothing was changed/) } finally { db.close() }
    assert.deepEqual(readFolderChoice(h.home), {})
  })
  test('a folder the owner names with TABS_DATA_ROOT', async () => {
    const h = home(), set = data(path.join(h.home, 'mine'), 'mine')
    const db = openDb(set, decl)
    try { await assert.rejects(askFolder(set, db, h.other, { env: { TABS_DATA_ROOT: set }, home: h.home }), /is set with TABS_DATA_ROOT.*To open .*Restored, set TABS_DATA_ROOT to it/) } finally { db.close() }
    assert.deepEqual(folderState(set, { env: { TABS_DATA_ROOT: set }, home: h.home }), { root: set, fixed: true, earlier: [] })
    assert.equal(folderState(':memory:', { env, home: h.home }).fixed, true)
  })
  test('going back is not held up by damage: that folder was in use as it is, and a start restores its own copies', async () => {
    const h = home()
    fs.mkdirSync(path.join(h.own, 'backups'), { recursive: true })
    fs.copyFileSync(path.join(h.own, 'server.db'), path.join(h.own, 'backups', 'server-auto-2026-12-01T00-00-00-000Z.db'))
    await use(h, h.other)
    fs.writeFileSync(path.join(h.own, 'server.db'), 'junk '.repeat(4000))
    await use(h, h.own)
    assert.equal(owner(h.own), 'current')
  })
})
