import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataRootId, dataRootWarning, FOLDER_FILE, isHomeFolder, lastingRoot, readFolderChoice, resolveDataRoot } from '../dataroot.js'

const touch = (home: string, dir: string, ...files: string[]) => {
  mkdirSync(join(home, dir), { recursive: true })
  for (const f of files) writeFileSync(join(home, dir, f), '{}')
}
const mk = () => mkdtempSync(join(tmpdir(), 'bh-root-'))

test('resolveDataRoot: env always wins', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db')
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: '/new' }, home), '/new')
  assert.equal(resolveDataRoot({ GROKBOT_DATA_ROOT: '/old' }, home), '/old')
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: '/new', GROKBOT_DATA_ROOT: '/old' }, home), '/new')
})

test('resolveDataRoot: neither folder has data -> new default', () => {
  const home = mk()
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse'))
  touch(home, '.grokbot-clone', 'server.json') // json alone is not data
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse'))
})

test('resolveDataRoot: legacy with data, new has only a stray server.json -> legacy', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db')
  touch(home, '.boathouse', 'server.json', 'settings.json')
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  assert.equal(dataRootWarning({}, home), null)
})

test('resolveDataRoot: both folders populated, no marker -> legacy, with a warning', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db')
  touch(home, '.boathouse', 'server.db', 'server.json')
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  assert.match(dataRootWarning({}, home) ?? '', /both .* hold data/)
})

test('resolveDataRoot: migration marker in new -> new, no warning', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db')
  touch(home, '.boathouse', 'server.db', '.migrated-from-grokbot-clone')
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse'))
  assert.equal(dataRootWarning({}, home), null)
})

const setTime = (home: string, file: string, iso: string) => utimesSync(join(home, file), new Date(iso), new Date(iso))

test('resolveDataRoot: a damaged DB that was moved aside keeps the legacy folder, even beside a stray new DB', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db.corrupt-2026-12-03T08-10-00-000Z')
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  touch(home, '.boathouse', 'server.db')
  setTime(home, '.boathouse/server.db', '2026-12-01T00:00:00Z') // a stray start, not used since
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  assert.match(dataRootWarning({}, home) ?? '', /both .* hold data; using .*\.grokbot-clone\./)
  touch(home, '.boathouse', '.migrated-from-grokbot-clone')
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse'))
})

test('resolveDataRoot: a damaged file left in the legacy folder loses to a new DB written after it (moved by hand), with no warning', () => {
  for (const written of ['server.db', 'server.db-wal']) {
    const home = mk()
    touch(home, '.grokbot-clone', 'server.db.corrupt-2026-10-03T08-10-00-000Z')
    touch(home, '.grokbot-clone/backups', 'server-auto-2026-10-02T08-10-00-000Z.db')
    touch(home, '.boathouse', 'server.db', 'server.db-wal')
    for (const f of ['server.db', 'server.db-wal']) setTime(home, `.boathouse/${f}`, f === written ? '2026-12-20T00:00:00Z' : '2026-10-01T00:00:00Z')
    assert.equal(resolveDataRoot({}, home), join(home, '.boathouse'), written)
    assert.equal(dataRootWarning({}, home), null)
  }
})

test('resolveDataRoot: neither folder has its DB -> the one with the newest copy or damaged file', () => {
  const aug = 'backups/server-auto-2026-08-01T08-10-00-000Z.db', oct = 'server.db.corrupt-2026-10-03T08-10-00-000Z'
  const today = ['backups/server-auto-2026-12-27T08-10-00-000Z.db', 'server.db.corrupt-2026-12-27T09-00-00-000Z']
  for (const old of [aug, oct]) for (const recent of today) for (const [stale, live] of [['.grokbot-clone', '.boathouse'], ['.boathouse', '.grokbot-clone']] as const) {
    const home = mk()
    for (const d of [stale, live]) mkdirSync(join(home, d, 'backups'), { recursive: true })
    touch(home, live, recent)
    touch(home, stale, old) // written last: the name says when it was made, a file copied by hand has a new date
    assert.equal(resolveDataRoot({}, home), join(home, live), `${stale}/${old} beside ${live}/${recent}`)
    rmSync(join(home, live, recent))
    assert.equal(resolveDataRoot({}, home), join(home, stale))
  }
})

test('resolveDataRoot: copies without a DB keep the legacy folder until the new one has a DB (moved by hand)', () => {
  const home = mk()
  touch(home, '.grokbot-clone/backups', 'server-auto-2026-12-03T08-10-00-000Z.db.part', 'notes.txt')
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse')) // neither is a complete copy
  touch(home, '.grokbot-clone/backups', 'server-auto-2026-12-03T08-10-00-000Z.db')
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  touch(home, '.boathouse', 'server.db')
  setTime(home, '.boathouse/server.db', '2026-12-01T00:00:00Z') // moved with its date, which is older than the last copy
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse'))
  assert.equal(dataRootWarning({}, home), null)
})

test('leaveAppBundle: only a cwd inside the bundle moves to the data root (and sets PYTHONDONTWRITEBYTECODE)', async () => {
  const { inAppBundle, leaveAppBundle } = await import('../dataroot.js')
  const root = mkdtempSync(join(tmpdir(), 'lab-')) + '/data'
  assert.ok(inAppBundle('/Applications/Boathouse.app/Contents/Resources', undefined))
  assert.ok(inAppBundle('/opt/res/sub', '/opt/res') && inAppBundle('/opt/res', '/opt/res'))
  assert.ok(!inAppBundle('/opt/resources2', '/opt/res') && !inAppBundle('/Users/a/code/app', '/opt/res'))
  const moves: string[] = []
  const env: NodeJS.ProcessEnv = { BOATHOUSE_RESOURCES: '/opt/res' }
  assert.equal(leaveAppBundle(root, env, '/Users/a/code', (d) => moves.push(d)), null)
  assert.equal(moves.length, 0); assert.equal(env.PYTHONDONTWRITEBYTECODE, undefined)
  assert.match(leaveAppBundle(root, env, '/opt/res/server', (d) => moves.push(d))!, /inside the app bundle/)
  assert.deepEqual(moves, [root]); assert.equal(env.PYTHONDONTWRITEBYTECODE, '1'); assert.ok(existsSync(root))
  const kept: NodeJS.ProcessEnv = { PYTHONDONTWRITEBYTECODE: '0' }
  leaveAppBundle(root, kept, '/x.app/Contents/Resources', () => {})
  assert.equal(kept.PYTHONDONTWRITEBYTECODE, '0')
})

test('dataRootId: 12 hex, stable, path-normalised, differs per root', () => {
  assert.match(dataRootId('/a/b'), /^[0-9a-f]{12}$/)
  assert.equal(dataRootId('/a/b'), dataRootId('/a/b/../b'))
  assert.notEqual(dataRootId('/a/b'), dataRootId('/a/c'))
})

const choose = (home: string, c: unknown) => writeFileSync(join(home, FOLDER_FILE), typeof c === 'string' ? c : JSON.stringify(c))

test('resolveDataRoot: a folder chosen in place of the home folder is used while it has data, also when the app names the home folder', () => {
  const home = mk()
  touch(home, '.boathouse', 'server.db')
  touch(home, 'Restored', 'server.db')
  const own = join(home, '.boathouse'), other = join(home, 'Restored')
  choose(home, { root: other, before: [own] })
  assert.equal(resolveDataRoot({}, home), other)
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: own }, home), other)
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: join(home, '.grokbot-clone') }, home), other)
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: '/somewhere' }, home), '/somewhere', 'a path of the owner\'s own is never redirected')
  rmSync(join(other, 'server.db'))
  assert.equal(resolveDataRoot({}, home), own, 'gone (a drive that is not connected): the earlier data')
})

test('resolveDataRoot: a folder that is only asked for is not used yet, and a file that cannot be read changes nothing', () => {
  const home = mk()
  touch(home, '.boathouse', 'server.db')
  touch(home, 'Restored', 'server.db')
  const own = join(home, '.boathouse')
  for (const c of [{ next: { root: join(home, 'Restored'), seq: 5 } }, '{"root":"/x', 'null', '7', { root: 7 }, { root: 'relative/path' }]) {
    choose(home, c)
    assert.equal(resolveDataRoot({}, home), own, JSON.stringify(c))
  }
  choose(home, { root: '/a', next: { root: '/b', seq: 'x' }, trying: 'yes', before: ['/c', 3], failed: { root: '/d', why: 1, at: 2 }, more: 1 })
  assert.deepEqual(readFolderChoice(home), { root: '/a', next: { root: '/b', seq: 0 }, before: ['/c'], failed: { root: '/d', why: '1', at: 2 } })
})

test('lastingRoot: the chosen folder goes by the name of the one it stands in for; any other keeps its own', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db')
  const own = join(home, '.grokbot-clone')
  assert.equal(lastingRoot('/restored', home), '/restored')
  choose(home, { root: '/restored' })
  assert.equal(lastingRoot('/restored', home), own)
  assert.equal(lastingRoot('/elsewhere', home), '/elsewhere')
  assert.equal(lastingRoot(own, home), own)
  assert.deepEqual([own, join(home, '.boathouse'), join(home, 'Restored'), '/restored'].map((d) => isHomeFolder(d, home)), [true, true, false, false])
})
