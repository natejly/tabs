import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recover } from '../ctx.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import type { PluginManifest } from './types.js'

const plug = (id: string, start: PluginManifest['start']): PluginManifest => ({ id, name: id, icon: 'x', version: '1.0.0', description: id, tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, halt: () => 0, start })

test('registry.stop() waits for async plugin stops', async () => {
  let done = false
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('slow', () => () => new Promise<void>((r) => setTimeout(() => { done = true; r() }, 50)))])
  try {
    await recover(ctx)
    await ctx.plugins.stop()
    assert.equal(done, true)
  } finally { cleanup() }
})

test('registry.stop() gives up on a stop that never resolves', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('hung', () => () => new Promise<void>(() => {}))])
  try {
    await recover(ctx)
    const t0 = Date.now()
    await ctx.plugins.stop(100)
    assert.ok(Date.now() - t0 < 1000)
  } finally { cleanup() }
})
