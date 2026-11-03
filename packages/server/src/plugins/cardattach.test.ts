import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../testutil.js'
import type { PluginManifest } from './types.js'

const plug = (id: string, cards?: PluginManifest['cards']): PluginManifest => ({ id, name: id, icon: 'x', version: '1.0.0', description: id, tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, ...(cards ? { cards } : {}) })
const body = (pluginId: string, type: string, data: unknown, state: 'active' | 'done' = 'active') => ({ kind: 'widget' as const, pluginId, type, data, fallback: 'f', state })

test('kernel attaches body.card from the owning plugin, refreshes on data/state change, omits it without a spec', () => {
  const calls: string[] = []
  const withCards = plug('cp', {
    'cp.a': { model: (d, s) => { calls.push(`${s}`); return { title: String((d as { t: string }).t), lines: [], rows: [], actions: s === 'active' ? [{ label: 'Go', action: 'go' }] : [] } } },
    'cp.none': { model: () => undefined },
    'cp.boom': { model: () => { throw new Error('boom') } },
  })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [withCards, plug('np')])
  try {
    const a = ctx.agents.ensureMain()
    const add = (b: ReturnType<typeof body>) => ctx.tx.add(a.id, a.currentSessionId!, b)
    const e = add(body('cp', 'cp.a', { t: 'one' }))
    const w = (id: string) => ctx.tx.get(id)!.body as Extract<ReturnType<typeof body>, object> & { card?: { title: string; actions: unknown[] } }
    assert.equal(w(e.entryId).card?.title, 'one'); assert.equal(w(e.entryId).card?.actions.length, 1)
    ctx.tx.update(e.entryId, { data: { t: 'two' } } as never)
    assert.equal(w(e.entryId).card?.title, 'two')
    ctx.tx.update(e.entryId, { state: 'done' } as never)
    assert.equal(w(e.entryId).card?.actions.length, 0)
    assert.equal(w(e.entryId).data && (w(e.entryId) as { fallback: string }).fallback, 'f') // payload fields untouched
    // no spec for the type / spec returns undefined / throws / plugin without cards: widget still posts, no `card` key
    for (const [p, t] of [['cp', 'cp.other'], ['cp', 'cp.none'], ['cp', 'cp.boom'], ['np', 'np.x']] as const) {
      const x = add(body(p, t, { t: 'z' }))
      assert.equal('card' in ctx.tx.get(x.entryId)!.body, false, t)
    }
    // a stale card is dropped when the spec stops producing one
    const b = add(body('cp', 'cp.boom', {}))
    ctx.tx.update(b.entryId, { state: 'done' })
    assert.equal('card' in ctx.tx.get(b.entryId)!.body, false)
  } finally { cleanup() }
})
