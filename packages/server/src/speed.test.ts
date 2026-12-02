import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TurnRequest, StreamHandlers } from './claude.js'
import type { Ctx } from './ctx.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

test('a single message starts the model call without waiting out the burst window @quarantine', { skip: !process.env.QUARANTINE && 'quarantined' }, async () => {
  const claude = new FakeClaude([[text('ok')]])
  let at = 0
  let t0 = 0
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => { at = Date.now() - t0; return orig(req, h) }
  const { ctx, cleanup } = makeCtx(claude)
  ctx.loop.batchMs = 1500
  try {
    const id = ctx.agents.ensureMain().id
    t0 = Date.now() // from the send, not ctx setup: DB + plugin boot under full-suite load ate the budget
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'ping hello there' })
    await ctx.loop.idle(id)
    assert.ok(at < 500, `model call at ${at}ms`)
  } finally { cleanup() }
})

test('the first token is in the transcript before the model call finishes, and working starts before it', async () => {
  const claude = new FakeClaude([[text('Hi there')]])
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let ctx!: Ctx
  let id = ''
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    h.start('text')
    h.delta('text', 'Hi')
    const live = ctx.tx.page(id).find((e) => e.body.kind === 'assistant_text')
    assert.equal(live?.body.kind === 'assistant_text' && live.body.text, 'Hi')
    assert.equal(live?.body.kind === 'assistant_text' && live.body.streaming, true)
    assert.equal(ctx.agents.get(id)!.status, 'thinking')
    await gate
    return orig(req, h)
  }
  const made = makeCtx(claude)
  ctx = made.ctx
  id = ctx.agents.ensureMain().id
  try {
    const sent = ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'go' })
    const until = Date.now() + 2000
    while (ctx.agents.get(id)!.status === 'idle' && Date.now() < until) await new Promise((r) => setTimeout(r, 5))
    assert.equal(ctx.agents.get(id)!.status, 'thinking')
    release()
    await sent
    await ctx.loop.idle(id)
  } finally { made.cleanup() }
})

test('loop jsonl records ttft, cache hit, tokens, latency, cost and tool duration', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'todo_write', { todos: [{ content: 'a', status: 'pending' }] })], [text('done')]])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req: TurnRequest, h: StreamHandlers) => {
    const m = await orig(req, h)
    ;(m as { usage?: unknown }).usage = {
      input_tokens: 20, output_tokens: 5, cache_read_input_tokens: 80, cache_creation_input_tokens: 10,
      server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
    }
    return m
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner') // a plan model has no price, so no cost to record
    const id = ctx.agents.ensureMain().id
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'plan' })
    await ctx.loop.idle(id)
    const rows = ctx.trace.tail(50).map((l) => JSON.parse(l) as Record<string, unknown>)
    const model = rows.find((r) => r.type === 'model' && r.cacheRead === 80)
    assert.ok(model, JSON.stringify(rows.filter((r) => r.type === 'model')))
    assert.equal(model!.cacheHit, true)
    assert.equal(model!.input, 20)
    assert.equal(model!.output, 5)
    assert.equal(typeof model!.ttftMs, 'number')
    assert.equal(typeof model!.latencyMs, 'number')
    assert.ok((model!.latencyMs as number) >= (model!.ttftMs as number))
    assert.ok((model!.costUsd as number) > 0)
    const tool = rows.find((r) => r.type === 'tool' && r.name === 'todo_write')
    assert.equal(typeof tool?.durationMs, 'number')
  } finally { cleanup() }
})

test('listing a slot\'s providers reads Settings once, not once per plugin', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    let reads = 0
    const get = ctx.settings.get.bind(ctx.settings)
    ctx.settings.get = () => { reads++; return get() }
    ctx.slots.providers(Object.keys(ctx.slots.defaults)[0] as Parameters<typeof ctx.slots.providers>[0])
    assert.ok(ctx.plugins.list().length > 10 && reads <= 1, `${reads} Settings reads for ${ctx.plugins.list().length} plugins`) // 7,000 reads in one send cost ~150 ms of the first reply (2026-11-07)
  } finally { cleanup() }
})
