import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateUsd } from '../usage.js'
import { FIREWORKS_LOW, describeModel, migrateOpenAi, normModel, priceOf, splitModel, tierModel } from './models.js'

const t = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite: 1e6, serverTools: 0 }

test('model ids: bare is anthropic, prefix splits once', () => {
  assert.deepEqual(splitModel('claude-sonnet-5-5'), { provider: 'anthropic', id: 'claude-sonnet-5-5' })
  assert.deepEqual(splitModel('fireworks:accounts/fireworks/models/x:y'), { provider: 'fireworks', id: 'accounts/fireworks/models/x:y' })
  assert.deepEqual(splitModel('weird:thing'), { provider: 'weird', id: 'thing' }) // unknown prefix: the router refuses it by name
  assert.equal(normModel('claude-haiku-5-5'), 'anthropic:claude-haiku-5-5')
  assert.equal(normModel('openai:gpt-5'), 'openai:gpt-5')
})

test('prices: anthropic unchanged, openai known, unknown is $0 and unpriced', () => {
  assert.equal(estimateUsd('anthropic:claude-sonnet-5-5', t), estimateUsd('claude-sonnet-5-5', t))
  assert.equal(estimateUsd('openai:gpt-5', t), 1.25 + 10 + 0.125 + 1.25 * 1.25)
  assert.equal(estimateUsd('openai:some-new-model', t), 0)
  assert.equal(estimateUsd('fireworks:accounts/fireworks/models/llama', { ...t, serverTools: 5 }), 0)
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

test('migrateOpenAi: removed ids -> gpt-6.1-terra, old cheap slots -> gpt-6.1-terra, idempotent', () => {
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
})

test('fireworks tiers point at live models, not the retired llama ids', () => {
  assert.equal(tierModel('fireworks', 'low'), FIREWORKS_LOW)
  assert.equal(tierModel('fireworks', 'medium'), 'fireworks:accounts/fireworks/models/glm-5p3')
  assert.equal(FIREWORKS_LOW, 'fireworks:accounts/fireworks/models/glm-5p3-flash') // low must be cheaper than medium (the -fast router was 1.5x)
  assert.ok(priceOf(FIREWORKS_LOW)!.in < priceOf(tierModel('fireworks', 'medium'))!.in)
  assert.equal(describeModel('fireworks', 'accounts/fireworks/models/glm-5p3-flash')?.label, 'glm-5p3-flash')
})

test('fireworks prices: three exact ids incl. cache read; unknown ids stay unpriced', () => {
  const fw = (id: string) => `fireworks:accounts/fireworks/${id}`
  const near = (a: number | undefined, b: number) => assert.ok(a !== undefined && Math.abs(a - b) < 1e-9, `${a} vs ${b}`)
  for (const [id, i, o, cached] of [['models/glm-5p3', 1.4, 4.4, 0.26], ['routers/glm-5p3-fast', 2.1, 6.6, 0.39], ['models/glm-5p3-flash', 0.15, 0.5, 0.03]] as const) {
    const p = priceOf(fw(id))
    assert.deepEqual([p?.in, p?.out, p?.cw], [i, o, 1])
    near(p && p.cr * p.in, cached)
  }
  assert.equal(priceOf(fw('routers/deepseek-v4p1-flash-1017-spot')), undefined)
  assert.equal(priceOf(fw('models/glm-6')), undefined)
  assert.equal(estimateUsd(fw('models/glm-6'), t), 0)
  // glm-5p3-fast: (10000*2.10 + 50000*0.39 + 1000*6.60) / 1e6 = $0.0471
  near(estimateUsd(fw('routers/glm-5p3-fast'), { input: 10_000, output: 1_000, cacheRead: 50_000, cacheWrite: 0, serverTools: 0 }), 0.0471)
  assert.equal(describeModel('fireworks', 'accounts/fireworks/models/glm-5p3')?.price, '$1.4 / $4.4 per 1M')
  assert.equal(describeModel('fireworks', 'accounts/fireworks/models/llama')?.price, undefined)
})

test('hardening: junk and unknown ids never throw, and every tier stays on its own provider', () => {
  for (const p of ['anthropic', 'openai', 'fireworks', 'local', 'claude-cli'] as const) for (const tier of ['medium', 'low'] as const) assert.equal(splitModel(tierModel(p, tier)).provider, p, `${p} ${tier}`)
  assert.equal(tierModel('opencode', 'low', 'opencode:x/y'), 'opencode:x/y') // no tiers: stays on itself
  assert.equal(tierModel('mycustom', 'medium', 'mycustom:m'), 'mycustom:m')
  for (const junk of ['', ':', 'a:', ':a', '::', ' ', 'x'.repeat(5000), '🙂:🙂', 'openai:', 'opencode:', 'fireworks:accounts/', 'claude-cli:', 'a:b:c', '\n']) {
    assert.doesNotThrow(() => { splitModel(junk); normModel(junk); priceOf(junk); estimateUsd(junk, t); migrateOpenAi(junk); migrateOpenAi(junk, true) }, JSON.stringify(junk.slice(0, 20)))
    assert.ok(!(estimateUsd(junk, t) < 0))
  }
  assert.equal(migrateOpenAi('openai:gpt-4-gone'), 'openai:gpt-6.1-terra') // a model the catalog dropped falls to the default, not to nothing
  assert.equal(migrateOpenAi('opencode:fake/m'), 'opencode:fake/m') // OpenCode ids are the owner's own: never rewritten
})

test('anthropic price table: first match wins, sonnet-5 is not sonnet-5-5, unknown is unpriced', () => {
  const row = (id: string) => { const p = priceOf(id)!; return [p.in, p.out, p.cr] }
  assert.deepEqual(row('claude-fable-5-2'), [8, 40, 0.025])
  assert.deepEqual(row('anthropic:claude-mythos-5-2'), [8, 40, 0.025])
  assert.deepEqual(row('claude-fable-5-1'), [10, 50, 0.1])
  assert.deepEqual(row('claude-opus-5-5'), [4, 20, 0.05])
  assert.deepEqual(row('anthropic:claude-opus-5-5'), row('claude-opus-5-5'))
  assert.deepEqual(row('claude-opus-4-6'), [5, 25, 0.1])
  assert.deepEqual(row('claude-sonnet-5-5'), [2, 10, 0.05])
  assert.deepEqual(row('claude-sonnet-5-5[1m]'), [2, 10, 0.05])
  assert.deepEqual(row('claude-sonnet-5'), [2, 10, 0.1])
  assert.deepEqual(row('claude-sonnet-5-20261001'), [2, 10, 0.1])
  assert.deepEqual(row('claude-sonnet-4-6'), [3, 15, 0.1])
  assert.deepEqual(row('claude-haiku-5-5'), [0.1, 0.5, 0.1])
  assert.deepEqual(row('claude-haiku-4-5'), [1, 5, 0.1])
  assert.equal(priceOf('claude-opus-5-5')!.cw, 1.25)
  assert.equal(priceOf('anthropic:claude-unknown-1'), undefined)
  assert.equal(priceOf('claude-cli:claude-opus-5-5'), undefined)
})

test('haiku 5.5 bills the whole call at the long-prompt rate over 100K prompt tokens', () => {
  const z = { output: 1e6, cacheRead: 0, cacheWrite: 0, serverTools: 0 }
  assert.equal(estimateUsd('claude-haiku-5-5', { ...z, input: 100_000 }), 0.01 + 0.5)
  assert.equal(estimateUsd('claude-haiku-5-5', { ...z, input: 100_001 }), 0.0500005 + 2.5)
  assert.equal(estimateUsd('claude-haiku-5-5', { ...z, input: 1, cacheRead: 100_000 }), (0.5 + 100_000 * 0.1 * 0.5) / 1e6 + 2.5) // cache tokens count toward the prompt
})
