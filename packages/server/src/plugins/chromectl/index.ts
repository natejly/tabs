import { z } from 'zod'
import { ownerOnly } from '../../auth.js'
import type { PluginManifest } from '../types.js'
import { brokerFor, chromeUpgrades } from './broker.js'
import { mcpRoute } from './mcp.js'
import { getSites, setSites } from './policy.js'
import { chromeTool } from './tool.js'

const chromectl: PluginManifest = {
  id: 'chromectl', name: 'Your Chrome', icon: 'globe', version: '1.0.0',
  description: "Let a Bot act in your own Chrome (a \"Boathouse\" tab group) through the Boathouse browser extension",
  defaultEnabled: false, tools: [chromeTool], hot: [], outbound: [], collections: ['chromectl'],
  // Page content is untrusted. No gateWhenTainted: the site allowlist is the gate, so reading never makes every click ask.
  untrusted: ['chrome'],
  guide: "The chrome tool acts in the owner's own signed-in Chrome. Pick it only when the task needs their logins or open pages; otherwise use the computer tool.",
  upgrades: chromeUpgrades,
  routes(app, ctx) {
    app.use('/api/chromectl/*', ownerOnly)
    app.get('/api/chromectl/status', (c) => c.json({ connected: brokerFor(ctx).connected, stopped: brokerFor(ctx).stopped, sites: getSites(ctx) }))
    app.put('/api/chromectl/sites', async (c) => c.json({ sites: setSites(ctx, z.object({ sites: z.array(z.string().max(255)).max(500) }).parse(await c.req.json()).sites) }))
    mcpRoute(app, ctx)
  },
}
export default chromectl
