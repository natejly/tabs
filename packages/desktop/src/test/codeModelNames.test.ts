import assert from 'node:assert/strict'
import test from 'node:test'
import { modelName, modelRows, rowOf } from '../renderer/src/plugins/claude-code/modelNames'

const claude = { id: 'claude-code', label: 'Claude Code' }
const L = [{ id: 'default', label: 'Default (recommended)', resolved: 'claude-opus-5-6' }, { id: 'opus', label: 'Opus 5.6', resolved: 'claude-opus-5-6' }, { id: 'sonnet', label: 'Sonnet 5.6', resolved: 'claude-sonnet-5-6' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }]

test('Default is the model it runs, on a button and in the list', () => {
  assert.equal(modelName(claude, L[0], L), 'Opus 5.6')
  assert.equal(modelName(claude, undefined, L), 'Opus 5.6') // a session that never chose one
  assert.deepEqual(modelRows([{ ...claude, ready: true, models: L }], 'claude-code').map((r) => r.name), ['Default (Opus 5.6)', 'Opus 5.6', 'Sonnet 5.6', 'Opus 5.5'])
  assert.equal(modelName(claude, { ...L[0]!, resolved: 'claude-opus-7-1' }, L), 'Opus 7.1') // one the list does not have
  assert.equal(modelName(claude, { ...L[0]!, resolved: 'sonnet' }, L), 'Sonnet 5.6') // the owner's own default, by its short name
})

test('Default with nobody to say what it runs carries its family', () => {
  const bare = [{ id: 'default', label: 'Default' }]
  assert.equal(modelName(claude, bare[0], bare), 'Claude (default)')
  assert.equal(modelName({ id: 'grok', label: 'Grok' }, bare[0], bare), 'Grok (default)')
  assert.equal(modelName({ id: 'grok', label: 'Grok' }, undefined), 'Grok (default)')
})

test('a running session\'s exact id is on its row, and the row that names the model goes before Default', () => {
  assert.equal(rowOf(L, 'claude-opus-5-6')?.id, 'opus')
  assert.equal(rowOf(L, 'claude-sonnet-5-6[1m]')?.id, 'sonnet')
  assert.equal(rowOf([...L, { id: 'opus[1m]', label: 'Opus 5.6 (1M)' }], 'opus[1m]')?.id, 'opus[1m]')
  assert.equal(rowOf(L, 'default')?.id, 'default')
  assert.equal(rowOf(L, 'gpt-5'), undefined)
  assert.equal(rowOf(L, undefined), undefined)
})

test('ids in the list read as names, an Other agent keeps its own', () => {
  assert.equal(modelName({ id: 'codex', label: 'Codex' }, { id: 'gpt-5.1-codex-max', label: 'gpt-5.1-codex-max' }), 'GPT-5.1 Codex Max')
  assert.equal(modelName({ id: 'acp', label: 'Other agents' }, { id: 'my-agent', label: 'my-agent' }), 'my-agent')
})
