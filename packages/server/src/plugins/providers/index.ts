import { backgroundChoices } from '../../providers/background.js'
import { capsInfo } from '../../providers/caps.js'
import { denyNonOwner } from '../../auth.js'
import { allProviders, forgetModels } from '../../providers/keys.js'
import { catalogStatus, loadCatalog, onCatalogChanged, refreshCatalog, REFRESH_MS } from '../../providers/modelcatalog.js'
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
  halt: () => 0, // a list fetch is a read with its own timeout: nothing to stop
  // The Claude model list: the cached one at once, a fetch soon after start (sign-in checks settle first), then every few hours.
  start: (ctx) => {
    loadCatalog(ctx.cfg.dataRoot)
    const off = onCatalogChanged(() => { forgetModels(ctx, 'claude-cli') })
    if (process.env.NODE_TEST_CONTEXT !== undefined) return off // a unit test never fetches on its own
    const first = setTimeout(() => void refreshCatalog(ctx), 5000)
    const every = setInterval(() => void refreshCatalog(ctx), REFRESH_MS)
    first.unref(); every.unref()
    return () => { off(); clearTimeout(first); clearInterval(every) }
  },
  routes: (app, ctx) => {
    app.get('/api/providers/models', (c) => c.json(catalogStatus()))
    // The owner's "Refresh models": fetch now, whatever the list's age. A failure answers with the kept list and why.
    app.post('/api/providers/models/refresh', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await refreshCatalog(ctx, { force: true }))
    })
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
