import assert from 'node:assert/strict'
import { test } from 'node:test'
import { realKey, runMode, runReal, table } from './ctxindex.js'

test('eval (scripted fake model): the index answers as well as inline with a much smaller prompt', async () => {
  const inline = await runMode('inline'), index = await runMode('index')
  console.log('\n' + table([inline, index]))
  for (const r of [inline, index]) { assert.equal(r.correct, r.questions); assert.equal(r.falseNo, 0) }
  // The saving is what the index buys; both modes carry the same hot-tool text, so a ratio drifts whenever that text grows. Measured: inline 25361 / index 12669 on origin/build (saving 12692), 25701 / 13009 with the box edit/range/job tools (saving 12692).
  assert.ok(inline.promptTokens - index.promptTokens >= 12_000, `saving ${inline.promptTokens - index.promptTokens} (inline ${inline.promptTokens}, index ${index.promptTokens})`)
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
