import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { PluginManifest } from './plugins/types.js'
import { contextLine, systemBlocks } from './prompt.js'
import { mem } from './plugins/optmem/optmem.js'
import { buildSnapshot, buildSystem, cachePrefix } from './snapshot.js'
import { loadMemo, saveMemo } from './feel.js'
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
    assert.doesNotMatch(cachePrefix(a.system, a.tools), /\[\w{3} \w{3} \d+ \d{4}|vegetarian/)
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

test('contextLine is compact, zoned, and notes a gap only past an hour', () => {
  const now = new Date('2026-10-28T03:31:00Z') // 11:31 PM EDT on Oct 27
  const at = (ago: number) => contextLine('America/New_York', now, now.getTime() - ago)
  assert.equal(contextLine('America/New_York', now), '[Tue Oct 27 2026 11:31 PM ET]')
  assert.equal(at(30 * 60_000), '[Tue Oct 27 2026 11:31 PM ET]')
  assert.equal(at(5 * 3_600_000), '[Tue Oct 27 2026 11:31 PM ET] (resumed after 5 hours)')
  assert.equal(at(3 * 86_400_000), '[Tue Oct 27 2026 11:31 PM ET] (resumed after 3 days)')
  assert.match(contextLine('Not/AZone', now), /^\[2026-10-28T03:31:00.000Z\]$/)
})

test('earlier messages stay a byte-identical prefix when the clock jumps days', async () => {
  const claude = new FakeClaude([[text('one')], [text('two')], [text('three')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    for (const [i, t] of ['a', 'b', 'c'].entries()) {
      if (i === 2) { // the owner comes back 3 days later: age the thread memo instead of faking Date
        const memo = loadMemo(ctx.db, ctx.agents.get(main.id)!.currentSessionId!)!
        saveMemo(ctx.db, ctx.agents.get(main.id)!.currentSessionId!, { ...memo, updatedAt: Date.now() - 3 * 86_400_000 })
      }
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: `m${i}`, text: t })
      await ctx.loop.idle(main.id)
    }
    const strip = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'cache_control' ? undefined : x))) as { role: string; content: unknown }[]
    const calls = claude.calls.map((c) => ({ sys: JSON.stringify(c.system) + JSON.stringify(c.tools), msgs: strip(c.messages).map((m) => JSON.stringify(m)), raw: JSON.stringify(c.system) }))
    for (let n = 0; n < 2; n++) {
      assert.equal(calls[n]!.sys, calls[n + 1]!.sys)
      calls[n]!.msgs.forEach((m, k) => assert.equal(m, calls[n + 1]!.msgs[k]))
    }
    for (const c of calls) assert.doesNotMatch(c.raw, /\[\w{3} \w{3} \d+ \d{4}/)
    assert.doesNotMatch(calls[0]!.msgs.at(-1)!, /resumed after/)
    assert.doesNotMatch(calls[1]!.msgs.at(-1)!, /resumed after/)
    assert.match(calls[2]!.msgs.at(-1)!, /resumed after 3 days/)
  } finally { cleanup() }
})

test('a computerless Bot never sees the box in its system prompt or guides; a computer Bot still does', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const sys = async (plugins: string[], taskLocation?: 'host' | 'box') => {
      ctx.settings.put({ taskLocation })
      const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins })
      return (await buildSystem(ctx, agent, buildSnapshot(ctx, agent, { provider: 'anthropic' }))).map((b) => b.text).join('\n')
    }
    for (const loc of [undefined, 'host', 'box'] as const) {
      const none = await sys(['core', 'files', 'mac'], loc)
      assert.ok(!/home\/box|box_|your own computer/.test(none), `${loc}: ${none.match(/.{40}(home\/box|box_|your own computer).{20}/)?.[0]}`)
    }
    const withBox = await sys(['core', 'files', 'computer'], 'box')
    assert.ok(withBox.includes('box_shell') && withBox.includes('/home/box/files'))
  } finally { cleanup() }
})
