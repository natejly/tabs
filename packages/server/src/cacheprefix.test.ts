import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { PluginManifest } from './plugins/types.js'
import { systemBlocks } from './prompt.js'
import { mem } from './plugins/optmem/optmem.js'
import { cachePrefix } from './snapshot.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

test('stable persona blocks are reused when only the tail changes', () => {
  const agent = { name: 'Boathouse', instructions: 'be brief' } as Agent
  const skills = [{ name: 's', description: 'd' }]
  const a = systemBlocks(agent, { skills })
  const b = systemBlocks(agent, { skills, context: ['clock moved'] })
  assert.equal(a[0], b[0])
  assert.equal(a[1], b[1])
  assert.equal(b.length, a.length + 1)
})

test('cache prefix is byte-stable across turns when memory and the clock change', async () => {
  const claude = new FakeClaude([[text('one')], [text('two')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hello' })
    await ctx.loop.idle(main.id)
    mem(ctx).append(main.id, 'Owner is a vegetarian')
    await new Promise((r) => setTimeout(r, 5))
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'again' })
    await ctx.loop.idle(main.id)
    const [a, b] = [claude.calls[0]!, claude.calls[1]!]
    assert.equal(cachePrefix(a.system, a.tools), cachePrefix(b.system, b.tools))
    assert.equal(JSON.stringify(a.system), JSON.stringify(b.system)) // wake pinned for the session; the history breakpoint includes it
    assert.notEqual(JSON.stringify(a.messages), JSON.stringify(b.messages))
    assert.doesNotMatch(cachePrefix(a.system, a.tools), /Current time|vegetarian/)
    assert.doesNotMatch(JSON.stringify(b.system), /vegetarian/)
    const rows = ctx.trace.tail(50).map((l) => JSON.parse(l) as { type: string; ttftMs?: number; latencyMs?: number; costUsd?: number; cacheHit?: boolean })
    assert.ok(rows.some((r) => r.type === 'step'))
    const model = rows.find((r) => r.type === 'model')
    assert.equal(typeof model?.ttftMs, 'number')
    assert.equal(typeof model?.latencyMs, 'number')
    assert.equal(typeof model?.costUsd, 'number')
    assert.equal(typeof model?.cacheHit, 'boolean')
  } finally { cleanup() }
})

test('a user send is thinking before the model is asked', async () => {
  let seen = ''
  const peek: PluginManifest = {
    id: 'peek', name: 'Peek', icon: 'x', version: '1', description: 'peek', tools: [], hot: [], outbound: [], defaultEnabled: false,
    notes: (ctx, agent) => { seen = ctx.agents.get(agent.id)?.status ?? ''; return Promise.resolve(undefined) },
  }
  const claude = new FakeClaude([[text('hi')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [peek])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'peek'] })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hello' })
    await ctx.loop.idle(main.id)
    assert.equal(seen, 'thinking')
  } finally { cleanup() }
})

test('tool calls log duration and a subagent logs spawn and finish', async () => {
  const claude = new FakeClaude([
    [toolUse('t1', 'task', { description: 'dig', prompt: 'look', background: false })],
    [text('child done')],
    [text('ok')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    const rows = ctx.trace.tail(80).map((l) => JSON.parse(l) as { type: string; name?: string; durationMs?: number; phase?: string; status?: string })
    const tool = rows.find((r) => r.type === 'tool' && r.name === 'task')
    assert.equal(typeof tool?.durationMs, 'number')
    assert.ok(rows.some((r) => r.type === 'subagent' && r.phase === 'spawn'))
    assert.ok(rows.some((r) => r.type === 'subagent' && r.phase === 'finish' && r.status === 'done'))
  } finally { cleanup() }
})
