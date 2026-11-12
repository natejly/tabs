import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PRODUCT_PROMPT } from '../prompt.js'
import { realKey, runMode, runReal, table } from './ctxindex.js'

test('eval (scripted fake model): the index answers as well as inline with a much smaller prompt', async () => {
  const inline = await runMode('inline'), index = await runMode('index')
  console.log('\n' + table([inline, index]))
  for (const r of [inline, index]) { assert.equal(r.correct, r.questions); assert.equal(r.falseNo, 0) }
  // The product prompt is the same constant on both sides, so it is subtracted: the test is about what the index saves of the variable context.
  // Measured 2026-11-12: inline 25691, index 13000, shared ~2500, so 10500 < 11595.
  const shared = Math.ceil(JSON.stringify(PRODUCT_PROMPT).length / 4)
  assert.ok(index.promptTokens - shared < (inline.promptTokens - shared) / 2, `${index.promptTokens} vs ${inline.promptTokens} (shared ${shared})`)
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
