import { PROVIDER_IDS, type ProviderId } from '@boathouse/protocol'
import { z } from 'zod'
import { allProviders, connect, forgetModels, providerInfo, removeKey } from '../../providers/keys.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'

const id = (s: string): ProviderId => (PROVIDER_IDS as string[]).includes(s) ? (s as ProviderId) : (() => { throw new HttpError(404, 'No such provider') })()

/** Model providers: encrypted API keys and the model lists. Not Bot-facing (no tools). */
const providers: PluginManifest = {
  id: 'providers',
  name: 'Providers',
  icon: 'key',
  version: '1.0.0',
  description: 'Model providers and their API keys',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  defaultEnabled: false,
  collections: ['provider_keys'],
  // Nothing else in the prompt names the serving model, so "what model are you" had no answer.
  ambient: true,
  contextInfo: () => ({ label: 'Model', group: 'plugin' }),
  context: (ctx, agent) => `You are running on ${ctx.settings.modelFor(agent)} (set by the owner in Settings; it may change per Bot or turn). If asked which model you are, say this.`,
  routes: (app, ctx) => {
    app.get('/api/providers', async (c) => c.json(await allProviders(ctx)))
    app.put('/api/providers/:id', async (c) => {
      const p = id(c.req.param('id') ?? '')
      const { key } = z.object({ key: z.string().trim().min(8).max(500) }).parse(await c.req.json())
      return c.json(await connect(ctx, p, key))
    })
    app.delete('/api/providers/:id', async (c) => {
      const p = id(c.req.param('id') ?? '')
      removeKey(ctx, p)
      forgetModels(ctx, p)
      return c.json(await providerInfo(ctx, p))
    })
  },
}
export default providers
