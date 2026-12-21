import type { Hono } from 'hono'
import { z } from 'zod'
import { fileStore } from '../../secrets.js'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'
import { addProvider, checkRef, listProviders, removeProvider } from './providers.js'

const providerBody = z.object({
  name: z.string().trim().max(40), mode: z.enum(['desktop', 'service-account', 'connect']),
  account: z.string().max(200).optional(), host: z.string().max(300).optional(), token: z.string().max(2000).optional(),
})

// Owner only: these hold sign-in material and read from the owner's password manager.
function routes(app: Hono, ctx: Ctx): void {
  app.get('/api/secrets/providers', (c) => denyNonOwner(c) ?? c.json({ providers: listProviders(ctx) }))
  app.post('/api/secrets/providers', async (c) => denyNonOwner(c) ?? c.json({ providers: addProvider(ctx, providerBody.parse(await c.req.json())) }))
  app.delete('/api/secrets/providers/:id', (c) => denyNonOwner(c) ?? c.json({ providers: removeProvider(ctx, c.req.param('id')) }))
  app.post('/api/secrets/check', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ provider: z.string().max(40), ref: z.string().max(600) }).parse(await c.req.json())
    return c.json(await checkRef(ctx, b.provider, b.ref))
  })
}

/** Provides the default `credential-store`; not Bot-facing. Also holds the named secret providers (1Password) that credential fields can read from. */
const secrets: PluginManifest = {
  id: 'secrets', name: 'Secret storage', icon: 'key', version: '1.0.0', description: 'Where Tabs keeps its own secrets',
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [], collections: ['secret_providers'], routes,
  provides: [{ slot: 'credential-store', id: 'file', label: 'File on this computer', description: 'A 0600 file in the data folder', impl: (ctx) => fileStore(ctx.cfg.dataRoot) }],
}
export default secrets
