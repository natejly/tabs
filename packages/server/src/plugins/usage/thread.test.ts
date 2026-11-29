import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { threadUsage } from './thread.js'

test('thread usage: sums the thread and its side turns only, prices API-key calls, counts the rest as unpriced', () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const a = ctx.agents.ensureMain().id
    const t = (input: number, output: number) => ({ input, output, cacheRead: 10, cacheWrite: 5, serverTools: 0 })
    ctx.usage.record({ agentId: a, sessionId: 'T1', model: 'openai:gpt-6.1-sol', tokens: t(1000, 200), billing: 'api_key' })
    ctx.usage.record({ agentId: a, sessionId: 'T1', model: 'openai:gpt-6.1-sol', tokens: t(500, 100), billing: 'api_key' })
    ctx.usage.record({ agentId: a, sessionId: 'T1~p1', model: 'openai:gpt-6-luna', tokens: t(10, 10), billing: 'subscription' })
    ctx.usage.record({ agentId: a, sessionId: 'T10', model: 'openai:gpt-6.1-sol', tokens: t(9999, 9999), billing: 'api_key' }) // not T1
    ctx.tx.add(a, 'T1', { kind: 'tool_call', toolUseId: 'u1', name: 'file_read', input: {}, status: 'done', startedAt: 1 } as never)
    ctx.tx.add(a, 'T1', { kind: 'tool_call', toolUseId: 'u2', name: 'file_read', input: {}, status: 'done', startedAt: 2 } as never)
    ctx.tx.add(a, 'T10', { kind: 'tool_call', toolUseId: 'u3', name: 'file_read', input: {}, status: 'done', startedAt: 3 } as never)
    const u = threadUsage(ctx.db, 'T1')
    assert.equal(u.calls, 3)
    assert.equal(u.input, 1510)
    assert.equal(u.output, 310)
    assert.equal(u.cacheRead, 30)
    assert.equal(u.priced, 2)
    assert.equal(u.unpriced, 1)
    assert.ok(u.usd > 0 && u.usd < 1)
    assert.equal(u.toolCalls, 2)
    assert.deepEqual(u.models, [{ model: 'openai:gpt-6.1-sol', calls: 2 }, { model: 'openai:gpt-6-luna', calls: 1 }])
    assert.deepEqual(threadUsage(ctx.db, 'nope'), { calls: 0, toolCalls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0, priced: 0, unpriced: 0, models: [] })
  } finally { m.cleanup() }
})
