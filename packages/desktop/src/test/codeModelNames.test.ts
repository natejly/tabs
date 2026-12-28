import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultName, engineIn, modelName, modelRows, rowOf } from '../renderer/src/plugins/claude-code/modelNames'
import { arrangeModels } from '../renderer/src/plugins/claude-code/tab/claude'

const claude = { id: 'claude-code', label: 'Claude Code' }
// as Claude Code 2.1 answers: the short names have no version in their label
const L = [{ id: 'default', label: 'Default (recommended)', resolved: 'claude-opus-5-6' }, { id: 'opus', label: 'Opus', resolved: 'claude-opus-5-6' }, { id: 'sonnet', label: 'Sonnet', resolved: 'claude-sonnet-5-6' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }]
const rows = (models: typeof L) => modelRows([{ ...claude, ready: true, models }], 'claude-code').map((r) => r.name)
const withDefault = (resolved: string) => [{ ...L[0]!, resolved }, ...L.slice(1)]

test('Default is the model it runs, on a button and in the list, with its version', () => {
  assert.equal(modelName(claude, 'default', L), 'Opus 5.6')
  assert.equal(modelName(claude, undefined, L), 'Opus 5.6') // a session that never chose one
  assert.equal(defaultName(claude, L), 'Default (Opus 5.6)')
  assert.deepEqual(rows(L), ['Default (Opus 5.6)', 'Opus 5.6', 'Sonnet 5.6', 'Opus 5.5'])
  assert.equal(modelName(claude, 'default', withDefault('claude-opus-7-1')), 'Opus 7.1') // one the list does not have
  assert.equal(modelName(claude, 'default', withDefault('sonnet')), 'Sonnet 5.6') // the owner's own default, by its short name
  assert.equal(modelName(claude, 'default', withDefault('opus[1m]')), 'Opus 5.6 (1M)')
})

test('a project that runs another model says so', () => {
  const e = { ...claude, models: L, defaultIn: { '/work/app': 'sonnet' } }
  assert.equal(modelName(claude, 'default', engineIn(e, '/work/app').models), 'Sonnet 5.6')
  assert.equal(engineIn(e, '/work/other'), e)
  assert.equal(engineIn(e, undefined), e)
})

test('Default with nobody to say what it runs carries its family', () => {
  const bare = [{ id: 'default', label: 'Default' }]
  assert.equal(modelName(claude, 'default', bare), 'Claude (default)')
  assert.equal(defaultName(claude, bare), 'Claude (default)')
  assert.equal(modelName({ id: 'grok', label: 'Grok' }, 'default', bare), 'Grok (default)')
  assert.equal(modelName({ id: 'grok', label: 'Grok' }, undefined), 'Grok (default)')
})

test('a running session\'s exact id is on its row and keeps its version, and the row that names the model goes before Default', () => {
  assert.equal(modelName(claude, 'claude-opus-5-6', L), 'Opus 5.6')
  assert.equal(modelName(claude, 'claude-opus-5-6[1m]', L), 'Opus 5.6 (1M)')
  assert.equal(modelName(claude, 'claude-haiku-5-5', L), 'Haiku 5.5')
  assert.equal(rowOf(L, 'claude-opus-5-6')?.id, 'opus')
  assert.equal(rowOf(L, 'claude-sonnet-5-6[1m]')?.id, 'sonnet')
  assert.equal(rowOf([...L, { id: 'opus[1m]', label: 'Opus (1M)' }], 'opus[1m]')?.id, 'opus[1m]')
  assert.equal(rowOf(L, 'default')?.id, 'default')
  assert.equal(rowOf(L, 'gpt-5'), undefined)
  assert.equal(rowOf(L, undefined), undefined)
})

test('the owner\'s typed-in models are their own rows, by their own names', () => {
  const all = arrangeModels(L, { custom: ['claude-opus-5-5[1m]', 'us.anthropic.claude-opus-5-5-v1:0', 'claude-opus-5-6 | Work Opus', 'glm-4.7:cloud', 'qwen3-coder:latest'] })
  assert.equal(rowOf(all, 'claude-opus-5-5[1m]')?.id, 'claude-opus-5-5[1m]')
  assert.equal(modelName(claude, 'claude-opus-5-6', all), 'Work Opus')
  assert.deepEqual(rows(all as typeof L).slice(3), ['Opus 5.5', 'Opus 5.5 (1M)', 'Opus 5.5 (us.anthropic.claude-opus-5-5-v1:0)', 'Work Opus', 'GLM 4.7 Cloud', 'Qwen3 Coder'])
  assert.equal(new Set(rows(all as typeof L)).size, all.length)
})

test('a typed-in id that a short name already stands for is that row, and its name stays', () => {
  const mine = arrangeModels(L, { custom: ['claude-opus-5-6'] })
  assert.deepEqual(rows(mine as typeof L), rows(L))
  assert.equal(modelName(claude, 'claude-opus-5-6', mine), 'Opus 5.6')
  assert.equal(modelName(claude, 'claude-opus-5-6[1m]', mine), 'Opus 5.6 (1M)')
  assert.equal(modelName(claude, 'default', mine), 'Opus 5.6')
  const starred = arrangeModels(L, { custom: ['claude-opus-5-6'], favorites: ['claude-opus-5-6'] }) // the owner starred it: it stays, and is no other model
  assert.equal(starred[0]!.id, 'claude-opus-5-6')
  assert.deepEqual(rows(starred as typeof L).slice(0, 3), ['Opus 5.6', 'Default (Opus 5.6)', 'Opus 5.6'])
  const own = arrangeModels(L, { custom: ['claude-opus-5-6'], hidden: ['opus'] }) // the short name is hidden: the typed-in one is how to pick it
  assert.deepEqual(rows(own as typeof L), ['Default (Opus 5.6)', 'Sonnet 5.6', 'Opus 5.5', 'Opus 5.6'])
  const bedrock = arrangeModels(L, { custom: ['us.anthropic.claude-opus-5-6-v1:0'] }) // another way to the same model is another row, and the short name keeps its version
  assert.deepEqual(rows(bedrock as typeof L), ['Default (Opus 5.6)', 'Opus 5.6', 'Sonnet 5.6', 'Opus 5.5', 'Opus 5.6 (us.anthropic.claude-opus-5-6-v1:0)'])
})

test('ids in the list read as names, an Other agent keeps its own', () => {
  assert.equal(modelName({ id: 'codex', label: 'Codex' }, 'gpt-5.1-codex-max', [{ id: 'gpt-5.1-codex-max', label: 'gpt-5.1-codex-max' }]), 'GPT-5.1 Codex Max')
  assert.deepEqual(modelRows([{ id: 'cursor', label: 'Cursor', ready: true, models: [{ id: 'sonnet-4.5', label: 'sonnet-4.5' }, { id: 'sonnet-4.5-thinking', label: 'sonnet-4.5-thinking' }] }], 'cursor').map((r) => r.name), ['Sonnet 4.5', 'Sonnet 4.5 Thinking'])
  assert.equal(modelName({ id: 'acp', label: 'Other agents' }, 'my-agent', [{ id: 'my-agent', label: 'my-agent' }]), 'my-agent')
})
