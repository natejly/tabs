import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ModelCapsInfo } from '@boathouse/protocol'
import { buildOverride, capChips, effortSupported } from '../renderer/src/lib/capChips'

const caps = (o: Partial<ModelCapsInfo> = {}): ModelCapsInfo => ({
  model: 'local:x', contextWindow: 131_072, vision: false, visionKnown: true, documents: false, tools: true, parallelTools: false, imageResults: false, structuredOutput: false, reasoning: false, promptCache: false,
  from: { contextWindow: 'provider', vision: 'built-in', reasoning: 'built-in', price: 'none', tools: 'built-in', documents: 'built-in', parallelTools: 'built-in', imageResults: 'built-in', structuredOutput: 'built-in' },
  ...o,
})

test('MA-3 15: effort follows the capability data for any model, with no provider name', () => {
  assert.equal(effortSupported(caps({ model: 'claude-cli:claude-opus-5-5', reasoning: true })), true)
  assert.equal(effortSupported(caps({ model: 'local:llama3', reasoning: false })), false)
  assert.equal(effortSupported(null), false)
  const src = readFileSync(new URL('../renderer/src/components/ComposerModel.tsx', import.meta.url), 'utf8')
  assert.ok(!/startsWith\('(anthropic|claude-cli):'\)/.test(src), 'the effort control must not special-case Claude by name')
})

test('MA-3 15: chips say "unknown" for unknown images, never "no"', () => {
  const unknown = capChips(caps({ visionKnown: false, from: { ...caps().from, vision: 'unknown' } }))
  assert.equal(unknown[0]!.state, 'unknown')
  assert.match(unknown[0]!.text, /unknown/i)
  assert.equal(capChips(caps())[0]!.state, 'no')
  assert.equal(capChips(caps({ vision: true }))[0]!.state, 'yes')
  assert.equal(capChips(caps())[2]!.text, '128K')
  assert.ok(!capChips(caps()).some((c) => /built in/.test(c.tip))) // the source is a Dev mode detail
  assert.ok(capChips(caps(), true).every((c) => /built in|provider/.test(c.tip)))
})

test('MA-3 15: Model details builds the override object and drops Detected fields', () => {
  assert.deepEqual(buildOverride({ vision: '', tools: '', imageResults: '' }), {})
  assert.deepEqual(
    buildOverride({ contextWindow: 8192.4, vision: 'yes', tools: 'no', documents: 'yes', parallelTools: '', imageResults: 'no', structuredOutput: 'yes', reasoning: '', priceIn: 0, priceOut: 3 }),
    { contextWindow: 8192, vision: true, tools: false, documents: true, imageResults: false, structuredOutput: true, priceIn: 0, priceOut: 3 },
  )
})
