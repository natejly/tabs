import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contextWindow } from './context.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('GET /api/agents/:id/context: real last-request size + estimated breakdown', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}` }
    const get = async () => (await app.request(`/api/agents/${a.id}/context`, { headers: h })).json() as Promise<any>
    assert.equal((await get()).used, 0) // nothing sent yet
    ctx.usage.setLast(a.currentSessionId, 'claude-sonnet-4-5', { input: 1_000, output: 5, cacheRead: 90_000, cacheWrite: 9_000, serverTools: 0 })
    const r = await get()
    assert.equal(r.used, 100_000)
    assert.equal(r.window, 200_000)
    assert.equal(r.cachedPct, 90)
    assert.deepEqual(r.breakdown.map((b: any) => b.label), ['System & persona', 'Tools', 'Memory', 'Files & context blocks', 'Conversation'])
    assert.ok(r.breakdown[0].tokens > 0 && r.breakdown[1].tokens > 0)
    assert.equal(r.breakdown.reduce((n: number, b: any) => n + b.tokens, 0), 100_000) // conversation = the remainder (used must exceed the estimated prompt, which grows as plugins are added)
    assert.equal((await app.request('/api/agents/nope/context', { headers: h })).status, 404)
    assert.equal(contextWindow('claude-opus[1m]'), 1_000_000)
  } finally {
    cleanup()
  }
})
