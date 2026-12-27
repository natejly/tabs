import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, priceModel } from '../../testutil.js'
import { routineUsed } from './used.js'

test('a routine\'s usage: tokens per payer, money only for metered keys, the last run apart', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const tokens = { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, serverTools: 0 }
    priceModel(ctx, 'openai:gpt-5', 1, 2)
    ctx.usage.record({ model: 'claude-cli:claude-opus-5-5', sessionId: 'rt:a:run1', source: 'routine', billing: 'subscription', tokens })
    ctx.usage.record({ model: 'openai:gpt-5', sessionId: 'rt:a:run2', source: 'routine', tokens })
    ctx.usage.record({ model: 'openai:gpt-5', sessionId: 'rt:ab:run1', source: 'routine', tokens }) // another routine
    const u = routineUsed(ctx, 'a', Date.now())
    assert.deepEqual(u.last.map((p) => [p.payer, p.tokens, p.metered, p.usd !== null]), [['openai_key', 1500, true, true]])
    assert.equal(u.month.length, 2)
    assert.deepEqual(u.month.find((p) => p.payer === 'claude_plan'), { payer: 'claude_plan', tokens: 1500, metered: false, usd: null })
    assert.deepEqual(routineUsed(ctx, 'a', Date.now() + 31 * 86_400_000), { last: [], month: [] })
  } finally { cleanup() }
})
