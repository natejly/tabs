import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolInputEvent } from '@boathouse/protocol'
import { BlockStreams } from './loop.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

const plugin: PluginManifest = {
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: [], outbound: [], defaultEnabled: false,
  tools: [
    { name: 'acme_stream', streamInput: true, description: 's', required: [], properties: { spec: { type: 'string' } }, summary: () => 's', run: async () => 'ok' },
    { name: 'acme_plain', description: 'p', required: [], properties: { spec: { type: 'string' } }, summary: () => 'p', run: async () => 'ok' },
  ],
}
const events = (ctx: ReturnType<typeof makeCtx>['ctx']) => {
  const seen: ToolInputEvent[] = []
  ctx.hub.subscribe((ch, p) => ch === 'toolinput' && seen.push(p as ToolInputEvent))
  return seen
}

test('a streamInput tool gets throttled tool_input events then done; a plain tool gets none', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'acme_stream', { spec: 'x'.repeat(200) }), toolUse('t2', 'acme_plain', { spec: 'y'.repeat(200) })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    const seen = events(ctx)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
    await waitFor(() => seen.some((e) => e.done))
    await ctx.loop.idle(main.id)
    assert.deepEqual(claude.calls[0]!.streamTools?.filter((n) => n.startsWith('acme_')), ['acme_stream']) // core's own streaming tools (ui_render) are also offered
    assert.ok(seen.every((e) => e.toolUseId === 't1' && e.name === 'acme_stream' && e.agentId === main.id))
    assert.equal(seen.at(-1)!.done, true)
    assert.equal(seen.at(-1)!.input, JSON.stringify({ spec: 'x'.repeat(200) }))
    assert.ok(seen.length < 52, 'throttled, not one event per 4-char chunk')
    const lens = seen.map((e) => e.input.length)
    assert.deepEqual(lens, [...lens].sort((a, b) => a - b))
  } finally { cleanup() }
})

test('quiet and held runs publish nothing', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const t = { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'm' }
    const seen = events(ctx)
    for (const s of [new BlockStreams(ctx, t, true), new BlockStreams(ctx, t, false, undefined, () => {})]) {
      s.toolInput('t1', 'acme_stream', '{"a"')
      s.close()
    }
    assert.equal(seen.length, 0)
    const live = new BlockStreams(ctx, t, false)
    live.toolInput('t1', 'acme_stream', '{"a"')
    live.close()
    assert.deepEqual(seen.map((e) => e.done), [undefined, true])
  } finally { cleanup() }
})

test('streamed input is scrubbed: secret shapes and vault values never reach the channel, even half-written', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.vault = { scrubAll: (t: string) => t.replaceAll('hunter2-secret', '[x]') } as never
    const main = ctx.agents.ensureMain()
    const t = { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'm' }
    const seen = events(ctx)
    const s = new BlockStreams(ctx, t, false)
    const key = 'sk-' + 'a1B2c3D4e5'.repeat(3)
    const body = `{"spec":"Text(\\"${key}\\") hunter2-secret end","title":"x"}`
    for (const ch of body) s.toolInput('t1', 'acme_stream', ch)
    s.close()
    assert.ok(seen.length >= 2)
    for (const e of seen) assert.ok(!e.input.includes('sk-a1') && !e.input.includes('hunter2') && !e.input.includes('sk-'), e.input)
    assert.ok(seen.at(-1)!.input.includes('[secret hidden]') && seen.at(-1)!.done)
  } finally { cleanup() }
})

test('validateInput coerces numeric and boolean strings in place; junk is still rejected', async () => {
  const { validateInput } = await import('./tools/validate.js')
  const def = { name: 't', required: [], properties: { n: { type: 'number' }, i: { type: 'integer' }, b: { type: 'boolean' }, s: { type: 'string' }, u: { type: ['string', 'number'] } } } as never
  const input: Record<string, unknown> = { n: '600', i: ' 8000 ', b: 'true', s: '12', u: '5' }
  assert.equal(validateInput(def, input), undefined)
  assert.deepEqual(input, { n: 600, i: 8000, b: true, s: '12', u: '5' })
  const f: Record<string, unknown> = { b: 'false' }
  assert.equal(validateInput(def, f), undefined)
  assert.equal(f.b, false)
  assert.match(validateInput(def, { n: 'abc' })!, /'n' must be number/)
  assert.match(validateInput(def, { i: '1.5' })!, /'i' must be integer/)
  assert.match(validateInput(def, { b: 'yes' })!, /'b' must be boolean/)
})
