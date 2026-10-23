import { mem, OWNER } from '../optmem/optmem.js'
import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'

type State = { id: string; done: boolean; at: number }
const state = (ctx: Ctx) => ctx.store<State>('onboarding')

/** First-run flow: only a brand-new install (no shared owner memory, one Bot, no conversation) that has not finished or skipped it. */
const status = (ctx: Ctx) => {
  const done = state(ctx).get('state')?.done === true
  const bots = ctx.agents.list().filter((a) => a.kind === 'bot')
  return { done, show: !done && bots.length === 1 && ctx.tx.count(bots[0]!.id) === 0 && mem(ctx).list(OWNER).length === 0 }
}

const onboarding: PluginManifest = {
  id: 'onboarding',
  name: 'Onboarding',
  icon: 'sparkles',
  version: '1.0.0',
  description: 'First-run welcome flow',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  defaultEnabled: false,
  collections: ['onboarding'],
  routes: (app, ctx) => {
    app.get('/api/onboarding', (c) => c.json(status(ctx)))
    // Server-owned flag: set only here (first `at` wins), never through PUT /api/settings.
    app.post('/api/onboarding/complete', (c) => {
      const s = state(ctx).get('state') ?? { id: 'state', done: true, at: Date.now() }
      state(ctx).put(s)
      return c.json({ done: true, at: s.at })
    })
  },
}
export default onboarding
