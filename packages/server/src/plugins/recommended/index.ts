import { denyNonOwner } from '../../auth.js'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { sandboxAvailable } from '../mcp/sandbox.js'
import { servers } from '../mcp/servers.js'
import type { PluginManifest } from '../types.js'
import { CATALOG, type Rec } from './catalog.js'
import { hasMcp, recommend } from './resolve.js'

const COLL = 'recommended_dismissed'
const dismissed = (ctx: Ctx) => ctx.store<{ id: string }>(COLL)

const view = (ctx: Ctx) => {
  const stored = servers(ctx).list()
  const pluginOf = (r: Rec) => (r.how.kind === 'app' ? ctx.plugins.get(r.how.pluginId) : r.how.kind === 'navigate' ? ctx.plugins.get(r.id) : undefined)
  const registered = (r: Rec) => r.integration ? true : r.how.kind !== 'app' && r.how.kind !== 'navigate' ? true : !!pluginOf(r)
  return recommend(CATALOG.filter(registered), {
    connected: (r) => r.integration || r.how.kind === 'mcp' || r.how.kind === 'local' ? hasMcp(stored, r) : r.done ? r.done(ctx) : pluginOf(r) ? ctx.plugins.status(pluginOf(r)!).state === 'ready' : false,
    dismissed: new Set(dismissed(ctx).list().map((d) => d.id)),
    sandbox: sandboxAvailable(),
    blocked: (r) => { const m = r.how.kind === 'app' ? pluginOf(r) : undefined; return m && ctx.plugins.isOff(m.id) ? `${m.name} is turned off in Settings.` : undefined },
    text: ctx.agents.list().filter((a) => a.kind === 'bot').map((a) => `${a.name} ${a.instructions.slice(0, 2000)}`).join('\n'),
  })
}

/** Settings > Connections > Recommended: what is worth connecting that is not yet, from `catalog.ts`; hiding one is stored here. */
const recommended: PluginManifest = {
  id: 'recommended',
  name: 'Recommended connections',
  icon: 'sparkle',
  version: '1.0.0',
  description: 'Suggests connections worth setting up',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  collections: [COLL],
  halt: () => 0,
  routes(app, ctx) {
    app.get('/api/recommended', (c) => c.json(view(ctx)))
    app.post('/api/recommended/dismiss', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const { id } = z.object({ id: z.string().max(100) }).parse(await c.req.json())
      if (CATALOG.some((r) => r.id === id)) dismissed(ctx).put({ id })
      return c.json(view(ctx))
    })
    app.post('/api/recommended/restore', (c) => {
      const no = denyNonOwner(c); if (no) return no
      for (const d of dismissed(ctx).list()) dismissed(ctx).del(d.id)
      return c.json(view(ctx))
    })
  },
}
export default recommended
