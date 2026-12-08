import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CODE_ENGINE_LABELS, CODE_ENGINES } from '@boathouse/protocol'
import { codingModelOptions, keepCodingModel } from '../renderer/src/lib/codingModel'
import { enforcesAsk } from '../renderer/src/plugins/claude-code/tab/model'

const grok = [{ id: 'default', label: 'Default' }, { id: 'grok-4.7', label: 'grok-4.7', isDefault: true }, { id: 'grok-4.6', label: 'grok-4.6' }]
const cursor = [{ id: 'auto', label: 'Auto', isDefault: true }, { id: 'grok-4.7-high', label: 'grok-4.7-high' }]

test('the Bot editor\'s coding model options are the engine\'s own list without the `default` pseudo-model; a saved value that is not listed stays visible', () => {
  assert.deepEqual(codingModelOptions('', grok).map((m) => m.id), ['grok-4.7', 'grok-4.6'])
  assert.deepEqual(codingModelOptions('grok-4.6', grok).map((m) => m.id), ['grok-4.7', 'grok-4.6'])
  assert.deepEqual(codingModelOptions('grok-4.5', grok).map((m) => m.id), ['grok-4.5', 'grok-4.7', 'grok-4.6'])
  assert.deepEqual(codingModelOptions('grok-4.5', undefined).map((m) => m.id), ['grok-4.5']) // list not loaded yet
  assert.deepEqual(codingModelOptions('', undefined), [])
})

test('changing the engine clears a coding model the new engine does not list: a Cursor id never goes to grok', () => {
  assert.equal(keepCodingModel('grok-4.7-high', cursor), 'grok-4.7-high')
  assert.equal(keepCodingModel('grok-4.7-high', grok), '')
  assert.equal(keepCodingModel('grok-4.7', cursor), '')
  assert.equal(keepCodingModel('grok-4.7', undefined), '') // engine not ready / no list: nothing is kept
  assert.equal(keepCodingModel('', grok), '')
})

test('Grok is a coding engine like Cursor: it has a label in the engine loops and the agent decides what to ask', () => {
  assert.ok(CODE_ENGINES.includes('grok') && CODE_ENGINES.includes('cursor-cli'))
  assert.equal(CODE_ENGINE_LABELS.grok, 'Grok')
  assert.equal(enforcesAsk({ engine: 'grok' }), false)
  assert.equal(enforcesAsk({ engine: 'cursor-cli' }), false)
  assert.equal(enforcesAsk({ engine: 'codex' }), true)
})
