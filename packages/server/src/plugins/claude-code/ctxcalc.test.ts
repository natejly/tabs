import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cachedPct, ctxOf, partsOf, usageTokens, windowFor } from './ctxcalc.js'

test('usageTokens: input + cache writes + cache reads, output left out (Claude Code /context: 2 + 22340 = 22342)', () => {
  assert.equal(usageTokens({ input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 22_340, output_tokens: 4 }), 22_342)
  assert.equal(usageTokens({ input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 900 }), 1005)
  assert.equal(usageTokens(undefined), 0)
})
test('cachedPct: the cache-read share', () => {
  assert.equal(cachedPct({ input_tokens: 2, cache_read_input_tokens: 22_340 }), 100)
  assert.equal(cachedPct({ input_tokens: 500, cache_creation_input_tokens: 500, cache_read_input_tokens: 1000 }), 50)
  assert.equal(cachedPct({}), undefined)
})
test('windowFor: the model in use, from Claude Code first, else the shared table', () => {
  assert.equal(windowFor('claude-haiku-5-5', { 'claude-haiku-5-5': { contextWindow: 1_000_000 } }), 1_000_000)
  // after /model the old model stays in the cumulative modelUsage: the new one is read by its own name
  const mu = { 'claude-opus-5-5': { contextWindow: 1_000_000 }, 'claude-haiku-4-5': { contextWindow: 200_000 } }
  assert.equal(windowFor('claude-haiku-4-5', mu), 200_000)
  assert.equal(windowFor('claude-opus-5-5', mu), 1_000_000)
  // no report: providers/caps.ts
  assert.equal(windowFor('claude-opus-5-5', undefined), 1_000_000)
  assert.equal(windowFor('claude-haiku-4-5', undefined), 200_000)
  assert.equal(windowFor('claude-sonnet-4-6', undefined), 200_000)
  assert.equal(windowFor('claude-sonnet-4-6', undefined, 'claude-sonnet-4-6[1m]'), 1_000_000) // the 1M beta flag
  assert.equal(windowFor(undefined, undefined, 'claude-fable-5-2'), 1_000_000)
})
test('ctxOf: percent of the window, capped, never past 100', () => {
  assert.deepEqual(ctxOf(22_342, 1_000_000), { pct: 2, tokens: 22_342, max: 1_000_000 })
  assert.equal(ctxOf(300_000, 200_000).pct, 100)
  assert.deepEqual(ctxOf(1, 2, { cachedPct: 80 }), { pct: 50, tokens: 1, max: 2, cachedPct: 80 })
})
test('partsOf: used rows, then the autocompact buffer and free space; deferred tools are left out', () => {
  const cats = [
    { name: 'System prompt', tokens: 142, kind: 'used' }, { name: 'System tools', tokens: 2285, kind: 'used' }, { name: 'Messages', tokens: 9879, kind: 'used' },
    { name: 'MCP tools (deferred)', tokens: 52_531, kind: 'deferred' }, { name: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' }, { name: 'Free space', tokens: 944_658, kind: 'free' }, { name: 'Empty', tokens: 0, kind: 'used' },
  ]
  assert.deepEqual(partsOf(cats), [
    { label: 'System prompt', tokens: 142 }, { label: 'System tools', tokens: 2285 }, { label: 'Messages', tokens: 9879 },
    { label: 'Autocompact buffer', tokens: 33_000, kind: 'buffer' }, { label: 'Free space', tokens: 944_658, kind: 'free' },
  ])
  assert.deepEqual(partsOf(undefined), [])
})
