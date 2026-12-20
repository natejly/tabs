import assert from 'node:assert/strict'
import test from 'node:test'
import { overrideCount, projectEngineOn, resolveRow } from './projectDefaults.js'

test('a project override wins, then the environment, then the built-in default', () => {
  const env = { mergeMethod: 'rebase' as const, model: '' }
  assert.deepEqual([resolveRow('mergeMethod', { mergeMethod: 'merge' }, env).value, resolveRow('mergeMethod', { mergeMethod: 'merge' }, env).source], ['merge', 'project'])
  assert.deepEqual([resolveRow('mergeMethod', {}, env).value, resolveRow('mergeMethod', {}, env).source], ['rebase', 'environment'])
  assert.deepEqual([resolveRow('mergeMethod', {}, {}).value, resolveRow('mergeMethod', {}, {}).source], ['squash', 'default'])
  assert.equal(resolveRow('model', { model: '' }, { model: 'opus' }).value, 'opus') // a cleared box inherits
  assert.equal(resolveRow('autoPull', { autoPull: false }, { autoPull: true }).value, false) // an explicit Off beats the environment's On
  assert.equal(resolveRow('model', undefined, {}).chain.length, 2) // the all-projects view has no project layer
})
test('engines are on unless a project switched them off; overrides are counted', () => {
  assert.equal(projectEngineOn({ engines: { codex: false } }, 'codex'), false)
  assert.equal(projectEngineOn({ engines: { codex: false } }, 'claude-code'), true)
  assert.equal(overrideCount({ model: 'x', engines: { codex: false }, disabledSkills: ['a', 'b'] }), 4)
})
