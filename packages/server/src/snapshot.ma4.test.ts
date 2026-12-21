import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setModelConfig } from './providers/registry.js'
import { buildSnapshot } from './snapshot.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import type { ToolDef } from './tools/types.js'

afterEach(() => setModelConfig(undefined, undefined))

const BLIND = 'local:mistral-7b'
const SEES = 'anthropic:claude-sonnet-4-5'
const tool = (name: string): ToolDef => ({ name, description: name, properties: {}, required: [], summary: () => name, async run() { return 'ok' } }) as ToolDef
const prov = (model: string) => model.split(':')[0] as any

function snap(model: string | undefined, o: { extra?: ToolDef[]; plugins?: string[]; overrides?: Record<string, object> } = {}) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any)
  try {
    ctx.settings.put({ loop: { toolSearch: 'auto' } }, 'owner')
    if (o.overrides) ctx.settings.put({ modelOverrides: o.overrides } as any, 'owner')
    const a = ctx.agents.ensureMain()
    ctx.agents.update(a.id, { plugins: o.plugins ?? ['core', 'files'] })
    const s = buildSnapshot(ctx, ctx.agents.get(a.id)!, { extra: o.extra, ...(model ? { model, provider: prov(model) } : {}) })
    return { s, names: [...s.owner.keys()] }
  } finally { cleanup() }
}

test('MA-4 a: html_preview (requires vision + imageResults) follows the model; no model known = offered', () => {
  const p = ['core', 'genui']
  assert.ok(!snap(BLIND, { plugins: p }).names.includes('html_preview'))
  assert.ok(snap(undefined, { plugins: p }).names.includes('html_preview'))
  assert.ok(snap(SEES, { plugins: p }).names.includes('html_preview'))
  assert.ok(!snap(SEES, { plugins: p, overrides: { [SEES]: { imageResults: false } } }).names.includes('html_preview'))
})

test('MA-4 b: an owner override tools:false gives no tools at all (extras too)', () => {
  const r = snap(BLIND, { extra: [tool('extra_one')], overrides: { [BLIND]: { tools: false } } })
  assert.deepEqual(r.names, [])
  assert.equal(r.s.params.length, 0)
  assert.ok(snap(BLIND, { extra: [tool('extra_one')] }).names.includes('extra_one'))
})

test('MA-4 d: a requires tool the model still calls gets a clear error, not "unknown tool"', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[toolUse('t1', 'html_preview', { html: '<p>x</p>' })], [text('ok')]]) as any)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'genui'], model: BLIND })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'preview' })
    await ctx.loop.idle(main.id)
    const out = JSON.stringify(ctx.tx.page(main.id, undefined, 100, main.currentSessionId))
    assert.match(out, /needs a model that reads images/)
  } finally { cleanup() }
})

test('MA-4 e: no provider and no model: no provider swap and no tool search', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any)
  ctx.settings.put({ loop: { toolSearch: 'native' } }, 'owner')
  try {
    const a = ctx.agents.ensureMain()
    const s = buildSnapshot(ctx, ctx.agents.get(a.id)!, {})
    assert.equal(s.deferred, 0)
    assert.ok(!s.params.some((p: any) => p.strict || p.defer_loading))
  } finally { cleanup() }
})
