import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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

test('resolveDataRoot: a damaged DB that was moved aside keeps the legacy folder, even beside a stray new DB', () => {
  const home = mk()
  touch(home, '.grokbot-clone', 'server.db.corrupt-2026-12-03T08-10-00-000Z')
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  touch(home, '.boathouse', 'server.db')
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  touch(home, '.boathouse', '.migrated-from-grokbot-clone')
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse'))
})

test('resolveDataRoot: copies without a DB keep the legacy folder until the new one has a DB (moved by hand)', () => {
  const home = mk()
  touch(home, '.grokbot-clone/backups', 'server-auto-2026-12-03T08-10-00-000Z.db.part', 'notes.txt')
  assert.equal(resolveDataRoot({}, home), join(home, '.boathouse')) // neither is a complete copy
  touch(home, '.grokbot-clone/backups', 'server-auto-2026-12-03T08-10-00-000Z.db')
  assert.equal(resolveDataRoot({}, home), join(home, '.grokbot-clone'))
  touch(home, '.boathouse', 'server.db')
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
