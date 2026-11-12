import assert from 'node:assert/strict'
import { test } from 'node:test'
import { realKey, runMode, runReal, table } from './ctxindex.js'

test('eval (scripted fake model): the index answers as well as inline with a much smaller prompt', async () => {
  const inline = await runMode('inline'), index = await runMode('index')
  console.log('\n' + table([inline, index]))
  for (const r of [inline, index]) { assert.equal(r.correct, r.questions); assert.equal(r.falseNo, 0) }
  // The index must save at least this many prompt tokens. An absolute floor, not a ratio, because the product prompt is the same constant on both sides.
  // Measured 2026-11-12 on the merged tree: inline 26080, index 13389, saving 12691 (12692 on origin/build); the floor sits about 100 under it.
  assert.ok(inline.promptTokens - index.promptTokens >= 12_590, `${index.promptTokens} vs ${inline.promptTokens}: saving ${inline.promptTokens - index.promptTokens}`)
  assert.ok(index.inputTokens < inline.inputTokens)
  assert.ok(index.cachedCostTokens < inline.cachedCostTokens)
  assert.ok(index.prefixReusePct >= 90 && inline.prefixReusePct >= 90)
  assert.equal(inline.summaryCalls, 0) // flag off: no model calls for the index
})

test('eval (real provider): only with BOATHOUSE_EVAL_ANTHROPIC_KEY', { skip: !realKey() }, async () => {
  const rows = await runReal(realKey()!)
  console.log('\n' + table(rows))
  for (const r of rows) assert.ok(r.correct >= r.questions - 2, `${r.mode} ${r.correct}/${r.questions}`)
})
