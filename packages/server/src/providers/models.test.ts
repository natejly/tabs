import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateUsd } from '../usage.js'
import { describeModel, normModel, priceOf, splitModel } from './models.js'

const t = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, serverTools: 0 }

test('model ids: bare is anthropic, prefix splits once', () => {
  assert.deepEqual(splitModel('claude-sonnet-5-5'), { provider: 'anthropic', id: 'claude-sonnet-5-5' })
  assert.deepEqual(splitModel('fireworks:accounts/fireworks/models/x:y'), { provider: 'fireworks', id: 'accounts/fireworks/models/x:y' })
  assert.deepEqual(splitModel('weird:thing'), { provider: 'anthropic', id: 'weird:thing' })
  assert.equal(normModel('claude-haiku-5-5'), 'anthropic:claude-haiku-5-5')
  assert.equal(normModel('openai:gpt-5'), 'openai:gpt-5')
})

test('prices: anthropic unchanged, openai known, unknown is $0 and unpriced', () => {
  assert.equal(estimateUsd('anthropic:claude-sonnet-5-5', t), estimateUsd('claude-sonnet-5-5', t))
  assert.equal(estimateUsd('openai:gpt-5', t), 1.25 + 10 + 0.125 + 1.25)
  assert.equal(estimateUsd('openai:some-new-model', t), 0)
  assert.equal(estimateUsd('fireworks:accounts/fireworks/models/llama', { ...t, serverTools: 5 }), 0)
  assert.equal(priceOf('openai:some-new-model'), undefined)
})

test('describeModel hides non-chat models and labels known ones', () => {
  assert.equal(describeModel('openai', 'text-embedding-3-small'), undefined)
  assert.equal(describeModel('openai', 'whisper-1'), undefined)
  assert.equal(describeModel('openai', 'gpt-5-mini')?.hint, 'Fast')
  assert.equal(describeModel('anthropic', 'claude-sonnet-5-5')?.label, 'Claude Sonnet 5.5')
  assert.deepEqual(describeModel('fireworks', 'accounts/fireworks/models/llama-v3p3-70b', 131072), { id: 'fireworks:accounts/fireworks/models/llama-v3p3-70b', label: 'llama-v3p3-70b', contextWindow: 131072 })
})
