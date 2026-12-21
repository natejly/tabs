import { backgroundChoices } from '../../providers/background.js'
import { capsInfo } from '../../providers/caps.js'
import { allProviders } from '../../providers/keys.js'
import type { PluginManifest } from '../types.js'

/** Model lists, read only. Pasted API keys and custom endpoints are gone: models come from the Claude plan, the ChatGPT login and local servers. Not Bot-facing (no tools). */
const providers: PluginManifest = {
  id: 'providers',
  name: 'Providers',
  icon: 'key',
  version: '1.0.0',
  description: 'Model providers and their model lists',
  tools: [],
  hot: [],
  outbound: [],
  suggestable: false,
  defaultEnabled: false,
  // Old sealed key rows stay in the table, unread.
  collections: ['provider_keys'],
  // Nothing else in the prompt names the serving model, so "what model are you" had no answer.
  ambient: true,
  contextInfo: () => ({ label: 'Model', group: 'plugin' }),
  context: (ctx, agent) => `You are running on ${ctx.settings.modelFor(agent)} (set in Settings; may vary by Bot or turn). If asked your model, say this.`,
  routes: (app, ctx) => {
    app.get('/api/providers', async (c) => c.json(await allProviders(ctx)))
    app.get('/api/providers/background-model', async (c) => c.json(await backgroundChoices(ctx)))
    // With `model`: that model's caps. Without: one row per usable model in the connected lists (the picker's chips, one call per open). Read only.
    app.get('/api/providers/caps', async (c) => {
      const model = c.req.query('model')
      if (model) return c.json(capsInfo(model))
      return c.json((await allProviders(ctx)).flatMap((p) => p.models.map((m) => capsInfo(m.id))))
    })
  },
}
export default providers
