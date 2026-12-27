import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adoptLegacyEnv } from './envcompat.js'
import { resolveDataRoot } from './dataroot.js'

test('an old BOATHOUSE_ variable is read under its TABS_ name, and the old name is gone', () => {
  const env: NodeJS.ProcessEnv = { BOATHOUSE_DATA_ROOT: '/old', BOATHOUSE_UC_CREDENTIAL: 'c', PATH: '/bin' }
  adoptLegacyEnv(env)
  assert.deepEqual(env, { TABS_DATA_ROOT: '/old', TABS_UC_CREDENTIAL: 'c', PATH: '/bin' })
})

test('the new name wins when both are set; an empty one does not hide the old value', () => {
  const env: NodeJS.ProcessEnv = { BOATHOUSE_LOG_LEVEL: 'debug', TABS_LOG_LEVEL: 'warn', BOATHOUSE_URL: 'http://old', TABS_URL: '' }
  adoptLegacyEnv(env)
  assert.deepEqual(env, { TABS_LOG_LEVEL: 'warn', TABS_URL: 'http://old' })
})

test('the data root honours the old name even where nothing adopted the env: a throwaway run must never open the real folder', () => {
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: '/tmp/x' }, '/home/u'), '/tmp/x')
  assert.equal(resolveDataRoot({ BOATHOUSE_DATA_ROOT: '/tmp/x', TABS_DATA_ROOT: '/tmp/y' }, '/home/u'), '/tmp/y')
})
