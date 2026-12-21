import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateUsd } from '../usage.js'
import { FIREWORKS_LOW, describeModel, migrateOpenAi, normModel, priceOf, providerOf, splitModel, tierModel } from './models.js'
import { clearListedForTest, noteModels } from './registry.js'

const t = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, serverTools: 0 }

test('prices: anthropic unchanged, openai known, unknown is $0 and unpriced', () => {
  assert.equal(estimateUsd('anthropic:claude-sonnet-5-5', t), estimateUsd('claude-sonnet-5-5', t))
  assert.equal(estimateUsd('openai:gpt-5', t), 1.25 + 10 + 0.125 + 1.25 * 1.25)
  assert.equal(estimateUsd('openai:some-new-model', t), 0)
  assert.equal(estimateUsd('claude-cli:claude-unlisted', { ...t, serverTools: 5 }), 0)
  assert.equal(priceOf('openai:some-new-model'), undefined)
})

test('openai cache multipliers: writes 1.25x, reads 0.1x except 0.05x on 6.1 Sol/Terra', () => {
  assert.deepEqual([priceOf('openai:gpt-6.1-terra')!.cr, priceOf('openai:gpt-6.1-terra')!.cw], [0.05, 1.25])
  assert.equal(priceOf('openai:gpt-6.1-sol')!.cr, 0.05)
  assert.deepEqual([priceOf('openai:gpt-6-sol')!.cr, priceOf('openai:gpt-6-sol')!.cw], [0.1, 1.25])
})

test('describeModel hides non-chat models and labels known ones', () => {
  assert.equal(describeModel('openai', 'text-embedding-3-small'), undefined)
  assert.equal(describeModel('openai', 'whisper-1'), undefined)
  assert.equal(describeModel('openai', 'gpt-4.1'), undefined) // dropped from the catalog
  assert.equal(describeModel('openai', 'gpt-5-2025-08-07'), undefined)
  assert.deepEqual(describeModel('openai', 'gpt-6.1-sol'), { id: 'openai:gpt-6.1-sol', label: 'GPT-6.1 Sol', contextWindow: 1_050_000, group: 'latest', price: '$2 / $10 per 1M' })
  assert.equal(describeModel('openai', 'gpt-5-mini')?.group, 'older')
  assert.equal(describeModel('anthropic', 'claude-sonnet-5-5')?.label, 'Claude Sonnet 5.5')
  assert.deepEqual(describeModel('fireworks', 'accounts/fireworks/models/llama-v3p3-70b', 131072), { id: 'fireworks:accounts/fireworks/models/llama-v3p3-70b', label: 'llama-v3p3-70b', contextWindow: 131072 })
})

test('OpenAI prices match the published table', () => {
  assert.deepEqual([priceOf('openai:gpt-6-astra')?.in, priceOf('openai:gpt-6-astra')?.out], [10, 50])
  assert.deepEqual([priceOf('openai:gpt-6-luna')?.in, priceOf('openai:gpt-6-luna')?.out], [0.1, 0.5])
  assert.equal(priceOf('openai:gpt-4.1'), undefined)
})

test('migrateOpenAi (with OpenAI list cached): removed ids -> gpt-6.1-terra, old cheap slots -> gpt-6.1-terra, idempotent', () => {
  noteModels([{ id: 'openai:gpt-6.1-terra', label: 'Terra' }, { id: 'openai:gpt-5', label: 'GPT-5' }])
  assert.equal(migrateOpenAi('openai:gpt-4.1'), 'openai:gpt-6.1-terra')
  assert.equal(migrateOpenAi('openai:gpt-4o'), 'openai:gpt-6.1-terra')
  assert.equal(migrateOpenAi('openai:gpt-5.3-codex'), 'openai:gpt-6.1-terra') // unlisted gpt-5: that catalog is complete
  assert.equal(migrateOpenAi('openai:gpt-6.2-sol'), 'openai:gpt-6.2-sol') // the ChatGPT plan serves it; the catalog just lacks it
  assert.equal(migrateOpenAi('openai:gpt-5'), 'openai:gpt-5')
  assert.equal(migrateOpenAi('openai:gpt-5-mini'), 'openai:gpt-5-mini')
  assert.equal(migrateOpenAi('openai:gpt-5-mini', true), 'openai:gpt-6.1-terra')
  assert.equal(migrateOpenAi('openai:gpt-4o-mini', true), 'openai:gpt-6.1-terra')
  assert.equal(migrateOpenAi('fireworks:x', true), 'fireworks:x')
  assert.equal(migrateOpenAi('anthropic:claude-haiku-5-5', true), 'anthropic:claude-haiku-5-5')
  for (const m of ['openai:gpt-4.1', 'openai:gpt-5-nano']) assert.equal(migrateOpenAi(migrateOpenAi(m, true), true), migrateOpenAi(m, true))
  clearListedForTest()
})


test('splitModel keeps cursor: and grok: (an unknown prefix means the Claude plan, so these must not fall through); normModel and providerOf agree', () => {
  assert.deepEqual(splitModel('cursor:grok-4.7-high'), { provider: 'cursor', id: 'grok-4.7-high' })
  assert.deepEqual(splitModel('grok:grok-4.7'), { provider: 'grok', id: 'grok-4.7' })
  assert.deepEqual(splitModel('cursor:auto'), { provider: 'cursor', id: 'auto' })
  assert.deepEqual(splitModel('cursor:claude-opus-5-thinking-high'), { provider: 'cursor', id: 'claude-opus-5-thinking-high' }, 'a Claude model Cursor serves is still Cursor')
  assert.deepEqual(splitModel('grok:vendor/model:tag'), { provider: 'grok', id: 'vendor/model:tag' })
  for (const m of ['cursor:grok-4.7-high', 'grok:grok-4.7', 'cursor:auto']) {
    assert.equal(normModel(m), m)
    assert.equal(normModel(normModel(m)), m)
    assert.equal(providerOf(m), m.split(':')[0])
  }
  // the neighbours are unchanged
  assert.equal(providerOf('claude-opus-5-5'), 'claude-cli')
  assert.equal(providerOf('anthropic:claude-opus-5-5'), 'claude-cli')
  assert.equal(providerOf('cursors:x'), 'claude-cli')
  assert.equal(providerOf('groks:x'), 'claude-cli')
  assert.equal(providerOf('Cursor:x'), 'claude-cli', 'the prefix is exact')
  assert.equal(providerOf('openai:gpt-5'), 'openai')
  assert.equal(tierModel('cursor', 'low', 'cursor:auto'), 'cursor:auto', 'no cheaper sibling to guess')
})

test('Claude plan ids are priced (the table was unreachable behind a provider name splitModel never returns)', () => {
  assert.ok(priceOf('claude-cli:claude-sonnet-5-5')!.in > 0)
  assert.ok(estimateUsd('claude-cli:claude-opus-5-5', t) > 0)
})
