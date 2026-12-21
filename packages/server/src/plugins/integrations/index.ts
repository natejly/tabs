import type { IntegrationItem, IntegrationsResponse } from '@boathouse/protocol'
import { appOwner, type Principal } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { HttpError } from '../../util.js'
import { CtxWeakMap } from '../../rawctx.js'
import { connectRemote, manifestFor, onServerGone, pluginId, reservedIds, servers, type McpServer } from '../mcp/servers.js'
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

// What this boot's catalog is, per ctx (set by `migrateWith`), for the two generic seams in mcp/servers.ts.
const current = new CtxWeakMap<Entry[]>()
const listFor = (ctx: Ctx): Entry[] => current.get(ctx) ?? entries(ctx)
const rawIds = (): string[] => (Array.isArray(raw) ? (raw as { id?: unknown }[]).flatMap((e) => (typeof e?.id === 'string' ? [e.id] : [])) : [])
// Catalog ids are the catalog's own: the generic Add dialog never hands one to a hand-added server.
reservedIds((ctx) => [...rawIds(), ...(current.get(ctx) ?? []).map((e) => e.id)])
// Disconnect or remove of a catalog connection puts its card back.
onServerGone((ctx, rec) => {
  const e = rec.integration && listFor(ctx).find((x) => x.id === rec.integration!.id)
  if (e) ensurePlaceholder(ctx, e)
})

const normSet = (e: Entry): Map<string, string | undefined> => {
  const m = new Map<string, string | undefined>()
  if (!e.server) return m
  m.set(normUrl(e.server.url), undefined)
  for (const v of e.server.variants ?? []) m.set(normUrl(v.url), v.id)
  return m
}

/** Tag stored servers that sit at a catalog URL (once; only where `integration` is absent). Id, Bot toggles, policy, tokens and labels are untouched. */
export function adopt(ctx: Ctx, list: Entry[]): string[] {
  const done: string[] = []
  for (const e of list) {
    if (!e.server || e.needs) continue
    const urls = normSet(e)
    const all = servers(ctx).list()
    if (all.some((s) => s.integration?.id === e.id)) continue
    const rec = all.find((s) => !s.stdio && !s.source && !s.integration && urls.has(normUrl(s.url)))
    if (!rec) continue
    const variant = urls.get(normUrl(rec.url))
    const next: McpServer = { ...rec, integration: { id: e.id, ...(variant ? { variant } : {}), v: 1 } }
    servers(ctx).put(next)
    ctx.plugins.register(manifestFor(ctx, next))
    done.push(rec.id)
  }
  return done
}

/** The card of a catalog entry that is not connected yet: no tools, Connect opens the catalog page, and the real manifest replaces it under the same id. */
export function placeholder(ctx: Ctx, e: Entry): PluginManifest {
  const id = pluginId(e.id)
  return {
    id, name: e.name, icon: e.icon, homepage: e.homepage, version: '1.0.0', description: e.description.slice(0, 100),
    tools: [], hot: [], outbound: [], suggestable: true, autoEnable: false, defaultEnabled: false,
    connection: { provider: 'mcp' }, integration: e.id,
    status: () => ({ state: 'needs_connection', hint: `Connect ${e.name}` }),
    connectVia: () => ({ kind: 'open', target: `settings:integrations/${e.id}` }),
    async connect(c, input) {
      if (!e.server) throw new HttpError(400, `${e.name} cannot be connected here`)
      if (servers(c).get(e.id)) throw new HttpError(400, `${e.name} is already connected`)
      // The URL is the entry's own (or one of its variants); nothing the request says about the address, name, token or a command is read.
      let url = e.server.url
      let variant: string | undefined
      if (input.variant !== undefined) {
        const v = e.server.variants?.find((x) => x.id === input.variant)
        if (!v) throw new HttpError(400, 'Unknown variant')
        url = v.url; variant = v.id
      }
      const keep: Record<string, unknown> = {}
      for (const k of ['step', 'ticket', 'hash', 'redirectUri', 'code', 'state', 'iss', 'error']) if (k in input) keep[k] = input[k]
      return connectRemote(c, { name: e.name, url, input: keep, integration: { id: e.id, ...(variant ? { variant } : {}) } })
    },
    async disconnect() { /* nothing is connected */ },
  }
}

/** Register the card unless a stored server already holds the id (a hand-added one at another URL, or the connection itself). */
function ensurePlaceholder(ctx: Ctx, e: Entry): void {
  if (!e.server || e.needs) return
  const held = servers(ctx).list().find((s) => s.id === e.id || s.integration?.id === e.id)
  if (held) { if (!held.integration) log.warn('integrations', `${e.id}: a server you added already uses this id at another address, so the catalog card is not shown`); return }
  ctx.plugins.register(placeholder(ctx, e))
}

/** Boot work for a catalog: adopt, then cards. Order against the MCP plugin's own `migrate` does not matter: both register the same manifest for a stored server. */
export function migrateWith(ctx: Ctx, list: Entry[]): void {
  current.set(ctx, list)
  adopt(ctx, list)
  for (const e of list) ensurePlaceholder(ctx, e)
}

/** Re-register a connection's manifest (after its "New Bots" setting changed). */
export function reregister(ctx: Ctx, id: string): void {
  const rec = servers(ctx).list().find((s) => s.integration?.id === id)
  if (rec) ctx.plugins.register(manifestFor(ctx, rec))
}

/** The integrations catalog (`catalog.json`) merged with what is connected; each connectable entry is also a not-connected card (a placeholder) until connected. */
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
  migrate(ctx) { migrateWith(ctx, entries(ctx)) },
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
