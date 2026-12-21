import type { IntegrationItem, IntegrationsResponse } from '@boathouse/protocol'
import { appOwner, type Principal } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { servers } from '../mcp/servers.js'
import type { PluginManifest } from '../types.js'
import raw from './catalog.json'
import { loadCatalog, normUrl, urlsOf, type Entry } from './schema.js'

const where = (u: string) => { const x = new URL(u); return { host: x.host, path: x.pathname.replace(/\/+$/, '') } }

/** The catalog, validated once per plugin start; a bad entry is logged and dropped, never a boot failure. */
export function entries(ctx: Ctx, data: unknown = raw): Entry[] {
  return loadCatalog(data, { taken: (id) => !!ctx.plugins.get(id), log: (m) => log.warn('integrations', m) }).entries
}

export function items(ctx: Ctx, owner: boolean, list: Entry[]): IntegrationItem[] {
  const stored = new Set(servers(ctx).list().filter((s) => !s.stdio).map((s) => normUrl(s.url)))
  return list.map((e) => {
    const state: IntegrationItem['state'] = e.needs ? 'needs' : urlsOf(e).some((u) => stored.has(normUrl(u))) ? 'connected' : 'available'
    const base: IntegrationItem = { id: e.id, name: e.name, description: e.description, category: e.category, icon: e.icon, homepage: e.homepage, status: e.status, ...(e.needs ? { needs: e.needs } : {}), ...(e.blocker ? { blocker: e.blocker } : {}), state }
    if (!owner) return base
    return {
      ...base,
      ...(e.server ? { server: { ...where(e.server.url), ...(e.server.variants ? { variants: e.server.variants.map((v) => ({ id: v.id, name: v.name, path: where(v.url).path })) } : {}) } } : {}),
      ...(e.auth ? { auth: e.auth.kind === 'none' ? { kind: 'none' as const } : { kind: 'oauth' as const, client: typeof e.auth.client === 'string' ? e.auth.client : ('public' as const), ...(e.auth.scopes ? { scopes: e.auth.scopes } : {}) } } : {}),
      ...(e.server ? { tools: { riskyCount: Object.keys(e.tools?.risky ?? {}).length, readsCount: e.tools?.reads?.length ?? 0 } } : {}),
      ...(e.docs ? { docs: e.docs } : {}),
    }
  })
}

/** The integrations catalog (`catalog.json`) merged with what is connected. Data only in 3a: connecting comes with the entry-driven connect step. */
const integrations: PluginManifest = {
  id: 'integrations',
  name: 'Integrations',
  icon: 'plug',
  version: '1.0.0',
  description: 'The catalog of services Bots can connect to',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  collections: [],
  halt: () => 0,
  routes(app, ctx) {
    const list = entries(ctx)
    // A read only: a device sees which services exist, the endpoints and scopes belong to the owner.
    app.get('/api/integrations', (c) => {
      const owner = appOwner((c as unknown as { get(k: string): unknown }).get('principal') as Principal | undefined)
      return c.json({ items: items(ctx, owner, list) } satisfies IntegrationsResponse)
    })
  },
}
export default integrations
