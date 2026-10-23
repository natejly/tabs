import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SystemBlock, ToolParam } from './claude.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { contextLine } from './prompt.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { markLoaded } from './toolsearch.js'
import { addMac, FakeClaude, makeCtx } from './testutil.js'

const prefixThrough = <T extends { cache_control?: unknown }>(xs: T[]): string => {
  const i = xs.findIndex((x) => x.cache_control)
  assert.ok(i >= 0, 'cache breakpoint')
  return JSON.stringify(xs.slice(0, i + 1))
}

test('cached system and tool prefix stays byte-identical when a namespace loads; volatile text stays after it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    addMac(ctx)
    const agent = ctx.agents.update(ctx.agents.ensureMain().id, { name: 'Golden', instructions: 'Be golden.', plugins: LEGACY_PLUGINS })
    const session = agent.currentSessionId
    const first = buildSnapshot(ctx, agent, { provider: 'anthropic', session })
    const sys1 = await buildSystem(ctx, agent, first)
    assert.ok(first.namespaces.some((n) => n.id === 'mac'))
    assert.ok(!first.params.some((p) => (p as { name?: string }).name === 'host_shell'))
    const mac = ctx.plugins.get('mac')!.tools.map((t) => t.name)
    markLoaded(ctx, session, mac)
    const second = buildSnapshot(ctx, agent, { provider: 'anthropic', session })
    const sys2 = await buildSystem(ctx, agent, second)
    assert.equal(prefixThrough(sys1), prefixThrough(sys2))
    assert.equal(prefixThrough(first.params as (ToolParam & { cache_control?: unknown })[]), prefixThrough(second.params as (ToolParam & { cache_control?: unknown })[]))
    assert.ok(second.params.some((p) => (p as { name?: string }).name === 'host_shell'))
    assert.ok(second.params.length > first.params.length)
    assert.notEqual(JSON.stringify(sys1), JSON.stringify(sys2))
    const tail = (sys2 as SystemBlock[]).slice((sys2 as SystemBlock[]).findIndex((b) => b.cache_control) + 1).map((b) => b.text).join('\n')
    assert.match(tail, /Tool namespaces/)
    assert.doesNotMatch(tail, /^- mac:/m)
    assert.doesNotMatch(JSON.stringify(sys1), /Current time/)
    assert.match(contextLine('UTC', new Date('2020-01-01T00:00:00Z')), /2020/)
    assert.notEqual(contextLine('UTC', new Date('2020-01-01T00:00:00Z')), contextLine('UTC', new Date('2021-06-01T00:00:00Z')))
  } finally { cleanup() }
})
