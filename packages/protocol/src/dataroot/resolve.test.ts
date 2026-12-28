import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataRootId, dataRootWarning, resolveDataRoot } from '../dataroot.js'

const touch = (home: string, dir: string, ...files: string[]) => {
  mkdirSync(join(home, dir), { recursive: true })
  for (const f of files) writeFileSync(join(home, dir, f), '{}')
}
const mk = () => mkdtempSync(join(tmpdir(), 'bh-root-'))

test('resolveDataRoot: env always wins', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db')
  assert.equal(resolveDataRoot({ TABS_DATA_ROOT: '/new' }, home), '/new')
  assert.equal(resolveDataRoot({ GROKBOT_DATA_ROOT: '/old' }, home), '/old')
  assert.equal(resolveDataRoot({ TABS_DATA_ROOT: '/new', GROKBOT_DATA_ROOT: '/old' }, home), '/new')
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
  const env: NodeJS.ProcessEnv = { TABS_RESOURCES: '/opt/res' }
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

test('a unit test that names no data root gets a folder of its own process, never the owner\'s data; whoever names one, or a home, gets that', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db')
  const mod = JSON.stringify(new URL('../dataroot.ts', import.meta.url).href)
  const ask = (env: Record<string, string>) => {
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TABS_|BOATHOUSE_|GROKBOT_|NODE_TEST_CONTEXT$|NODE_OPTIONS$)/.test(k)))
    const r = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', `const { resolveDataRoot: f } = await import(${mod}); console.log(JSON.stringify([f(), f(process.env, '/h'), f({ ...process.env }), f() === f()]))`], { encoding: 'utf8', env: { ...base, HOME: home, ...env } })
    return JSON.parse(r.stdout) as [string, string, string, boolean]
  }
  const old = join(home, '.grokbot-clone')
  const [root, given, copied, same] = ask({ NODE_TEST_CONTEXT: 'child-v8' })
  assert.ok(root.startsWith(join(tmpdir(), 'boathouse-test-')) && same, root)
  assert.deepEqual([given, copied], ['/h/.boathouse', old])
  assert.equal(ask({ NODE_TEST_CONTEXT: 'child-v8', TABS_DATA_ROOT: '/mine' })[0], '/mine')
  assert.equal(ask({})[0], old, 'anything but a test')
})
