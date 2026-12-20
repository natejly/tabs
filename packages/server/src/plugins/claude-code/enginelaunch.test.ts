import '../../http.js' // loads the plugin graph in its usual order (a direct import of enginelaunch hits a cycle)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { claudeExtraArgs, cleanArgs, cleanBinary, cleanEnv } from './enginelaunch.js'
import { subOf, trackSub } from './plan.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-'))

test('env: names are checked and loader variables refused', () => {
  assert.throws(() => cleanEnv([{ key: 'LD_PRELOAD', value: 'x' }], [], root))
  assert.throws(() => cleanEnv([{ key: 'CODEX_HOME', value: 'x' }], [], root))
  assert.throws(() => cleanEnv([{ key: '1BAD', value: 'x' }], [], root))
  assert.throws(() => cleanEnv([{ key: 'A', value: '1' }, { key: 'A', value: '2' }], [], root))
  assert.deepEqual(cleanEnv([{ key: 'ANTHROPIC_BASE_URL', value: 'https://p.example' }], [], root), [{ key: 'ANTHROPIC_BASE_URL', value: 'https://p.example' }])
})

test('env: a sensitive value is sealed and a blank save keeps it; a vault reference stays plain', () => {
  const [a] = cleanEnv([{ key: 'ANTHROPIC_API_KEY', value: 'sk-secret-123', sensitive: true }], [], root)
  assert.ok(a!.sealed && !JSON.stringify(a).includes('sk-secret-123'))
  const [b] = cleanEnv([{ key: 'ANTHROPIC_API_KEY', sensitive: true }], [a!], root)
  assert.equal(b!.sealed, a!.sealed)
  assert.throws(() => cleanEnv([{ key: 'NEW_KEY', sensitive: true }], [a!], root))
  const [r] = cleanEnv([{ key: 'K', value: '{{vault:work-key}}', sensitive: true }], [], root)
  assert.deepEqual(r, { key: 'K', value: '{{vault:work-key}}' })
})

test('args: bypass and permission flags are refused, paths must be absolute', () => {
  assert.throws(() => cleanArgs(['--dangerously-skip-permissions']))
  assert.throws(() => cleanArgs(['-c', 'approval_policy=never']) && cleanArgs(['approval_policy=never']))
  assert.deepEqual(cleanArgs(['--verbose', ' --effort=high ']), ['--verbose', '--effort=high'])
  assert.throws(() => cleanBinary('relative/claude'))
  assert.equal(cleanBinary(''), '')
})

test('claude flags become extraArgs', () => {
  assert.deepEqual(claudeExtraArgs(['--verbose', '--effort', 'high', '--x=1', 'stray', '-s']), { verbose: null, effort: 'high', x: '1' })
})

test('a Codex sub-agent approval is named by the spawn call that made it', () => {
  const rec = {}
  trackSub(rec, undefined, { id: 'spawn1', name: 'Agent', input: { description: 'Reviewer' } })
  assert.deepEqual(subOf(rec, 'approval9', 'spawn1'), { name: 'Reviewer' })
  assert.deepEqual(subOf(rec, 'approval9', 'thread-x'), {})
  assert.equal(subOf(rec, 'approval9'), undefined)
})
