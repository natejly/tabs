import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sealedSpawn } from '../main/spawnGuard'

const tmpRoot = mkdtempSync(join(tmpdir(), 'bh-spawn-'))
const on = { BOATHOUSE_E2E: '1', BOATHOUSE_E2E_SPAWN_SERVER: '1', BOATHOUSE_DATA_ROOT: tmpRoot }

test('spawns only with E2E, the spawn flag and a data root inside the temp dir', () => {
  assert.equal(sealedSpawn(on, tmpRoot), true)
  assert.equal(sealedSpawn(on, join(tmpRoot, 'data')), true)
})
test('never without both flags or an explicit data root', () => {
  assert.equal(sealedSpawn({ ...on, BOATHOUSE_E2E: undefined }, tmpRoot), false)
  assert.equal(sealedSpawn({ ...on, BOATHOUSE_E2E_SPAWN_SERVER: '0' }, tmpRoot), false)
  assert.equal(sealedSpawn({ ...on, BOATHOUSE_DATA_ROOT: undefined }, tmpRoot), false)
})
test('never on real data: a home or app data folder fails even with the flags set', () => {
  for (const p of ['/Users/someone/.boathouse', '/Users/someone/.grokbot-clone', tmpdir(), '/', join(tmpRoot, '..', '..')]) assert.equal(sealedSpawn({ ...on, BOATHOUSE_DATA_ROOT: p }, p), false, p)
})
