import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeDial, ctxLevel } from '../renderer/src/lib/contextRing'

test('codeDial: used over window as a percent, with the hover text', () => {
  assert.deepEqual(codeDial({ pct: 42.4, tokens: 84_000, max: 200_000 }), { pct: 42, title: '42% of context \u00b7 84,000 / 200,000 tokens' })
  assert.equal(codeDial({ pct: 250, tokens: 5, max: 2 })!.pct, 100)
})
test('codeDial: unknown means hidden, never 0', () => {
  assert.equal(codeDial(undefined), null)
  assert.equal(codeDial({ pct: 0, tokens: 0, max: 0 }), null)
  assert.equal(codeDial({ pct: NaN, tokens: 1, max: 2 }), null)
  assert.equal(codeDial({ pct: 0, tokens: 0, max: 200_000 })!.pct, 0) // a known empty window is a real 0
})
test('ctxLevel thresholds match the Bot ring', () => {
  assert.deepEqual([0, 59, 60, 85, 86].map(ctxLevel), ['ok', 'ok', 'warn', 'warn', 'bad'])
})
