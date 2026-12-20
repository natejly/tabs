import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEGACY_PLUGINS } from '../builtin.js'
import { searchContract } from '../../slots.contract.js'
import type { SearchProvider } from '../../slots.js'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ProviderId } from '@boathouse/protocol'

const withKey = (key: string | undefined) => { if (key === undefined) delete process.env.BRAVE_API_KEY; else process.env.BRAVE_API_KEY = key }
const setup = (key: string | undefined, slotDefaults?: { search: string }) => {
  const saved = process.env.BRAVE_API_KEY
  withKey(key)
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, undefined, slotDefaults)
  const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: LEGACY_PLUGINS })
  return { ctx, agent, done: () => (cleanup(), withKey(saved)) }
}
const names = (ctx: ReturnType<typeof setup>['ctx'], agent: ReturnType<typeof setup>['agent'], provider: ProviderId) => {
  const s = buildSnapshot(ctx, agent, { provider })
  return { defs: s.defs.map((d) => d.name).filter((n) => n.startsWith('web_')), server: s.params.filter((p) => 'type' in p && /^web_/.test((p as { name: string }).name)).map((p) => (p as { name: string }).name) }
}
const provider = (id: string): SearchProvider => {
  const { ctx } = setup('k')
  return ctx.slots.providers('search').find((x) => x.p.id === id)!.p.impl as SearchProvider
}

const saved = process.env.BRAVE_API_KEY
process.env.BRAVE_API_KEY = 'k'
searchContract('model', () => provider('model'))
searchContract('brave', () => provider('brave'))
withKey(saved)

test('web: Anthropic keeps both built-in server tools and no local tools', () => {
  const s = setup(undefined)
  assert.deepEqual(names(s.ctx, s.agent, 'anthropic'), { defs: [], server: ['web_fetch', 'web_search'] })
  s.done()
})
test('web: OpenAI gets its built-in search and a local web_fetch', () => {
  const s = setup(undefined)
  const n = names(s.ctx, s.agent, 'openai')
  assert.deepEqual(n.server, ['web_search'])
  assert.deepEqual(n.defs, ['web_fetch'])
  s.done()
})
test('web: Fireworks reads pages, and searches only with a Brave key', () => {
  let s = setup(undefined)
  assert.deepEqual(names(s.ctx, s.agent, 'fireworks'), { defs: ['web_fetch'], server: [] })
  s.done()
  s = setup('k')
  assert.deepEqual(names(s.ctx, s.agent, 'fireworks').defs.sort(), ['web_fetch', 'web_search'])
  s.done()
})
test('web: choosing brave gives a local web_search on an Anthropic model', () => {
  const s = setup('k', { search: 'brave' })
  assert.deepEqual(names(s.ctx, s.agent, 'anthropic'), { defs: ['web_fetch', 'web_search'], server: [] })
  s.done()
})
test('web: choosing brave without a key makes the web plugin needs_connection with no web tools', () => {
  const s = setup(undefined, { search: 'brave' })
  const st = s.ctx.plugins.status(s.ctx.plugins.get('web')!)
  assert.equal(st.state, 'needs_connection')
  assert.match((st as { hint: string }).hint, /Add a Brave Search API key in Settings/)
  assert.deepEqual(names(s.ctx, s.agent, 'anthropic'), { defs: [], server: [] })
  s.done()
})
test('web: a Brave key saved in Settings is stored sealed and enables local search', () => {
  const s = setup(undefined)
  s.ctx.plugins.get('web')!.booted!(s.ctx)
  s.ctx.settings.put({ plugins: { web: { braveKey: 'BSA-secret' } } }, 'owner')
  const stored = s.ctx.settings.pluginSetting('web', 'braveKey') as string
  assert.ok(stored.startsWith('v1:') && !stored.includes('BSA-secret'))
  assert.deepEqual(names(s.ctx, s.agent, 'fireworks').defs.sort(), ['web_fetch', 'web_search'])
  s.done()
})
