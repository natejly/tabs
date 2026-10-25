import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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
