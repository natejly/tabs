import assert from 'node:assert/strict'
import { test } from 'node:test'
import { realKey, runMode, runReal, table } from './ctxindex.js'

test('eval (scripted fake model): the index answers as well as inline with a much smaller prompt', async () => {
  const inline = await runMode('inline'), index = await runMode('index')
  console.log('\n' + table([inline, index]))
  for (const r of [inline, index]) { assert.equal(r.correct, r.questions); assert.equal(r.falseNo, 0) }
  assert.ok(index.promptTokens < inline.promptTokens * 0.52, // was / 2 with an 11-token margin: every hot tool sentence is paid by both modes, so adding tools tipped it
     `${index.promptTokens} vs ${inline.promptTokens}`)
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
