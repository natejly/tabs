// Core calls plugin code through hooks (engineCold, performSuggestion) instead of importing it; same results with the plugin, a clean refusal without.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent, Suggestion } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../testutil.js'
import { engineCold } from '../slots.js'
import { mem, OWNER } from './optmem/optmem.js'
import type { PluginManifest } from './types.js'

const probe = (extra: Partial<PluginManifest>) => ({ id: 'probe', name: 'p', icon: 'x', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: false, ...extra }) as PluginManifest

test('engineCold: false when nothing is cold or the plugin is absent; true when a plugin says so; a throw is not cold', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ capabilities: { retrieval: 'keyword' } }, 'owner')
    assert.equal(engineCold(ctx), false, 'keyword engine: nothing to warm')
    ctx.plugins.register(probe({ engineCold: () => { throw new Error('boom') } }))
    assert.equal(engineCold(ctx), false)
    ctx.plugins.unregister('probe')
    let warmed = 0
    ctx.plugins.register(probe({ engineCold: () => (warmed++, true) }))
    assert.equal(engineCold(ctx), true)
    assert.equal(warmed, 1)
    ctx.plugins.unregister('probe')
    ctx.plugins.unregister('retrieval')
    assert.equal(engineCold(ctx), false, 'retrieval plugin absent')
  } finally { cleanup() }
})

test('suggestions: crew and profile cards are carried out by their plugin; without it the accept is refused, not thrown raw', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const bot = ctx.agents.ensureMain()
    const b = ctx.agents.create({ name: 'Second', instructions: 'x' })
    const card = (payload: Suggestion['payload']) => ({ payload }) as Suggestion
    const by = (s: Suggestion, ids: string[]) => (ctx.suggestions as unknown as { byPlugin(s: Suggestion, bot: Agent, ids: string[]): { result: Record<string, unknown>; detail: string } }).byPlugin(s, bot, ids)
    const crew = by(card({ kind: 'crew', name: 'Kitchen', memberIds: [bot.id, b.id] } as never), [bot.id, b.id])
    assert.match(crew.detail, /^Created crew "Kitchen" \(id .+\)\.$/)
    assert.deepEqual(crew.result.memberIds, [bot.id, b.id])
    const prof = by(card({ kind: 'profile', text: ' Likes tea ' } as never), [])
    assert.equal(prof.detail, 'Added to what every Bot knows about the owner.')
    assert.ok(mem(ctx).list(OWNER).some((l) => l.text === 'Likes tea'))
    ctx.plugins.unregister('crew')
    assert.throws(() => by(card({ kind: 'crew', name: 'X', memberIds: [bot.id, b.id] } as never), [bot.id, b.id]), (e) => (e as { status?: number }).status === 400)
  } finally { cleanup() }
})
