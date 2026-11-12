import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProviderInfo } from '@boathouse/protocol'
import { QUICK_CHECK_MODELS } from '@boathouse/protocol'
import { groupModels, groupQuick, modelName, modelOptions } from '../renderer/src/components/ModelSelect'
import { pickerState } from '../renderer/src/components/ModelPicker'
import { shownError } from '../renderer/src/lib/visibility'

const row = (id: string, pays?: 'plan' | 'key' | 'local', price?: string) => ({ id, label: id.split(':')[1]!, ...(pays ? { pays } : {}), ...(price ? { price } : {}) })
const provider = (id: ProviderInfo['id'], connected: boolean, models: ProviderInfo['models']): ProviderInfo => ({ id, name: id, connected, source: connected ? 'settings' : null, models })

test('one picker, three groups, a model on both lists once under the plan', () => {
  const groups = groupModels([
    provider('openai', true, [row('openai:gpt-5', 'plan', '$1'), row('openai:gpt-5', 'key', '$1'), row('openai:gpt-5-mini', 'key')]),
    provider('anthropic', true, [row('anthropic:claude-sonnet', 'key')]),
    provider('fireworks', false, [row('fireworks:other', 'key')]),
    provider('local', true, [row('local:qwen', 'local')]),
  ], true)
  assert.deepEqual(groups.map((g) => g.label), ['Your ChatGPT plan', 'API key (pay per use)', 'On this Mac (free)'])
  assert.deepEqual(groups[0]!.options.map((o) => o.id), ['openai:gpt-5'])
  assert.equal(groups[0]!.options[0]!.tag, 'ChatGPT plan')
  assert.match(groups[0]!.options[0]!.label, /\$1/)
  assert.deepEqual(groups[1]!.options.map((o) => [o.id, o.tag]), [['openai:gpt-5-mini', 'API key'], ['anthropic:claude-sonnet', 'API key']])
  assert.deepEqual(groups[2]!.options.map((o) => o.tag), ['On this Mac'])
  assert.equal(groupModels([provider('local', false, [row('local:qwen', 'local')])]).length, 0)
})

test('quick checks need OpenAI access, plan models are not repeated under the key, local needs a running runtime', () => {
  const plan = provider('openai', false, [row('openai:gpt-6-luna', 'plan')])
  const groups = groupQuick(QUICK_CHECK_MODELS, [plan], false)
  assert.deepEqual(groups.map((g) => g.label), ['Your ChatGPT plan', 'API key (pay per use)'])
  assert.deepEqual(groups[0]!.options.map((o) => o.id), ['openai:gpt-6-luna'])
  assert.deepEqual(groups[1]!.options.map((o) => o.id), ['decisions:gpt-6-luna'])
  assert.equal(groupQuick(QUICK_CHECK_MODELS, [plan], true).some((g) => g.label === 'On this Mac (free)'), true)
  assert.deepEqual(groupQuick(QUICK_CHECK_MODELS, [provider('openai', false, [])], true).flatMap((g) => g.options.map((o) => o.id)), ['local:qwen3-1.7b', 'local:gemma-3-1b'])
  assert.equal(groupQuick(QUICK_CHECK_MODELS, [provider('openai', true, [])], false).flatMap((g) => g.options).length, 2)
  assert.equal(groupQuick([{ ...QUICK_CHECK_MODELS[0]!, unavailable: 'x' }], [plan], true).length, 0)
  assert.equal(modelName([])('decisions:gpt-6-luna'), 'OpenAI Decisions (GPT-6 Luna)')
  const stopped = 'ChatGPT plan limit reached. Turn on "When my ChatGPT plan runs out, use my API key" in Settings → Models, or sign in again.'
  assert.equal(shownError(stopped, false), stopped)
  assert.equal(shownError('Using your API key, ChatGPT plan limit reached', false), 'Using your API key, ChatGPT plan limit reached')
})

test('locked models never appear in groupModels, and the picker state reports empty / not connected', () => {
  const locked = (id: string, why: string) => ({ ...row(id), unavailable: why })
  const list: ProviderInfo[] = [
    { ...provider('openai', false, []), unavailable: [locked('openai:gpt-6', 'Needs an OpenAI API key')] },
    { ...provider('claude-cli', false, []), unavailable: [locked('claude-cli:sonnet', 'Not signed in')] },
  ]
  const groups = groupModels(list)
  assert.deepEqual(groups, [])
  const st = pickerState('openai:gpt-6', [{ id: '', label: 'Use default' }], groups, (id) => (id === 'openai:gpt-6' ? 'GPT 6' : undefined))
  assert.deepEqual(st, { known: false, empty: true, currentLabel: 'GPT 6 (not connected)' })
  assert.equal(pickerState('x:y', [], groups).currentLabel, 'x:y (not connected)')
  const ok = groupModels([provider('anthropic', true, [row('anthropic:claude-sonnet', 'key')])])
  assert.deepEqual(pickerState('anthropic:claude-sonnet', [], ok), { known: true, empty: false, currentLabel: undefined })
  assert.equal(pickerState('v', [{ id: 'v', label: 'V' }]).empty, false) // no groups: not a model picker
})

test('a plan-only OpenAI provider still lists its plan models', () => {
  const ids = modelOptions([provider('openai', false, [row('openai:gpt-5', 'plan')])]).map((o) => o.id)
  assert.deepEqual(ids, ['openai:gpt-5'])
})
