import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProviderInfo } from '@boathouse/protocol'
import { QUICK_CHECK_MODELS } from '@boathouse/protocol'
import { groupModels, groupQuick } from '../renderer/src/components/ModelSelect'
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

test('quick checks use the same groups and do not repeat a plan model under the key', () => {
  const groups = groupQuick(QUICK_CHECK_MODELS, new Set(['openai:gpt-6-luna']), false)
  assert.deepEqual(groups.map((g) => g.label), ['Your ChatGPT plan', 'API key (pay per use)', 'On this Mac (free)'])
  assert.deepEqual(groups[0]!.options.map((o) => o.id), ['openai:gpt-6-luna'])
  assert.deepEqual(groups[1]!.options.map((o) => o.id), ['decisions:gpt-6-luna'])
  assert.equal(groups[2]!.options.every((o) => o.disabled && o.reason === 'Not running'), true)
  const stopped = 'ChatGPT plan limit reached. Turn on "When my ChatGPT plan runs out, use my API key" in Settings → Models, or sign in again.'
  assert.equal(shownError(stopped, false), stopped)
  assert.equal(shownError('Using your API key, ChatGPT plan limit reached', false), 'Using your API key, ChatGPT plan limit reached')
})

test('models a key would unlock are a last group of disabled rows with the reason; usable groups are unchanged', () => {
  const locked = (id: string, why: string) => ({ ...row(id), unavailable: why })
  const groups = groupModels([
    { ...provider('openai', false, [row('openai:gpt-5', 'plan')]), unavailable: [locked('openai:gpt-5', 'Needs an OpenAI API key'), locked('openai:gpt-6', 'Needs an OpenAI API key')] },
    { ...provider('anthropic', false, []), unavailable: [locked('anthropic:claude-sonnet', 'Needs an Anthropic API key')] },
  ])
  assert.deepEqual(groups.map((g) => g.label), ['Your ChatGPT plan', 'Needs an API key'])
  assert.deepEqual(groups[1]!.options.map((o) => [o.id, o.disabled, o.reason]), [['openai:gpt-6', true, 'Needs an OpenAI API key'], ['anthropic:claude-sonnet', true, 'Needs an Anthropic API key']])
})
