import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveDataRoot } from '../dataroot.js'

test('resolveDataRoot: env, then a legacy dir that has data, else the new dir', () => {
  const home = mkdtempSync(join(tmpdir(), 'bh-root-'))
  const env = {} as NodeJS.ProcessEnv
  assert.equal(resolveDataRoot(env, home), join(home, '.boathouse'))
  mkdirSync(join(home, '.grokbot-clone'))
  writeFileSync(join(home, '.grokbot-clone', 'server.json'), '{}')
  assert.equal(resolveDataRoot(env, home), join(home, '.grokbot-clone'))
  mkdirSync(join(home, '.boathouse'))
  writeFileSync(join(home, '.boathouse', 'server.json'), '{}')
  assert.equal(resolveDataRoot(env, home), join(home, '.boathouse'))
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: '/new' }, home), '/new')
  assert.equal(resolveDataRoot({ GROKBOT_DATA_ROOT: '/old' }, home), '/old')
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: '/new', GROKBOT_DATA_ROOT: '/old' }, home), '/new')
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
