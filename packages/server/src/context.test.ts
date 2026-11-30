import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contextWindow } from './context.js'
import { createApp } from './http.js'
import { contextReport } from './context.js'
import { startFresh } from './plugins/botthreads/threads.js'
import { PRODUCT_PROMPT, PRODUCT_PROMPT_NO_BOX } from './prompt.js'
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

test('GET /api/agents/:id/context/system: the blocks the loop would send, behind auth', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    const app = createApp(ctx, 'tok'.repeat(20))
    const h = { Authorization: `Bearer ${'tok'.repeat(20)}` }
    assert.equal((await app.request(`/api/agents/${a.id}/context/system`)).status, 401)
    assert.equal((await app.request('/api/agents/nope/context/system', { headers: h })).status, 404)
    const r = await (await app.request(`/api/agents/${a.id}/context/system`, { headers: h })).json() as { blocks: { text: string; cached: boolean }[]; chars: number }
    assert.ok([PRODUCT_PROMPT, PRODUCT_PROMPT_NO_BOX].includes(r.blocks[0]!.text))
    assert.ok(r.blocks[1]!.text.startsWith(`Your name is ${a.name}.`) && r.blocks[1]!.cached)
    assert.equal(r.chars, r.blocks.reduce((n, b) => n + b.text.length, 0))
    // A secret-looking value in the Bot's instructions comes back scrubbed.
    ctx.agents.update(a.id, { instructions: 'Use ghp_SuperSecretValue1234567890 for the repo.' })
    const r2 = await (await app.request(`/api/agents/${a.id}/context/system`, { headers: h })).json() as { blocks: { text: string }[] }
    const all = r2.blocks.map((b) => b.text).join('\n')
    assert.ok(all.includes('Use ') && !all.includes('ghp_SuperSecret'))
  } finally {
    cleanup()
  }
})

test('contextReport: Start fresh drops the pre-divider request size at once; a later request counts again', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    const sid = a.currentSessionId
    ctx.msgs.append(sid, { role: 'user', content: 'x'.repeat(40_000) })
    ctx.usage.setLast(sid, 'claude-sonnet-4-5', { input: 1_000, output: 5, cacheRead: 90_000, cacheWrite: 9_000, serverTools: 0 })
    assert.equal((await contextReport(ctx, a)).used, 100_000)
    await new Promise((r) => setTimeout(r, 5)) // the divider must be newer than the request
    startFresh(ctx, a.id)
    const r = await contextReport(ctx, ctx.agents.get(a.id)!)
    assert.equal(r.used, 0)
    assert.equal(r.lastTurn, undefined)
    assert.equal(r.cachedPct, 0)
    assert.equal(r.lastTurnAt, null)
    assert.equal(r.breakdown.find((b) => b.label === 'Conversation')!.tokens, 0)
    assert.equal(r.sources!.find((s) => s.id === 'history')!.tokens, 0)
    assert.ok(r.breakdown.find((b) => b.label === 'System & persona')!.tokens > 0 && r.breakdown.find((b) => b.label === 'Tools')!.tokens > 0)
    await new Promise((r) => setTimeout(r, 5))
    ctx.usage.setLast(sid, 'claude-sonnet-4-5', { input: 5_000, output: 5, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
    assert.equal((await contextReport(ctx, ctx.agents.get(a.id)!)).used, 5_000)
  } finally {
    cleanup()
  }
})
