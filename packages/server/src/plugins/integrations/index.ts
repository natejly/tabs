import type { IntegrationItem, IntegrationsResponse } from '@boathouse/protocol'
import { appOwner, denyNonOwner, type Principal } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg, HttpError } from '../../util.js'
import { CtxWeakMap } from '../../rawctx.js'
import { classify } from '../mcp/classify.js'
import { bearer, cleanLabel, onLapse, refreshDue, type Strategy } from '../mcp/oauth.js'
import { callRaw, clientPolicy, closeSession, connectRemote, forget, manifestFor, onServerGone, onSignedIn, pluginId, reachOf, reservedIds, servers, session, type McpServer } from '../mcp/servers.js'
import { push } from '../notify/push.js'
import type { PluginManifest } from '../types.js'
import raw from './catalog.json'
import { loadCatalog, normUrl, tableOf, urlsOf, type Entry } from './schema.js'

const where = (u: string) => { const x = new URL(u); return { host: x.host, path: x.pathname.replace(/\/+$/, '') } }

/** The catalog, validated once per plugin start; a bad entry is logged and dropped, never a boot failure. */
export function entries(ctx: Ctx, data: unknown = raw): Entry[] {
  return loadCatalog(data, { taken: (id) => !!ctx.plugins.get(id), log: (m) => log.warn('integrations', m) }).entries
}

export function items(ctx: Ctx, owner: boolean, list: Entry[]): IntegrationItem[] {
  const stored = new Set(servers(ctx).list().filter((s) => !s.stdio).map((s) => normUrl(s.url)))
  return list.map((e) => {
    const state: IntegrationItem['state'] = e.needs ? 'needs' : urlsOf(e).some((u) => stored.has(normUrl(u))) ? 'connected' : 'available'
    const rec = e.server ? servers(ctx).list().find((s) => s.integration?.id === e.id) : undefined
    const base: IntegrationItem = { id: e.id, name: e.name, description: e.description, category: e.category, icon: e.icon, homepage: e.homepage, status: e.status, ...(e.needs ? { needs: e.needs } : {}), ...(e.blocker ? { blocker: e.blocker } : {}), state }
    if (!owner) return base
    return {
      ...base,
      ...(e.server ? { server: { ...where(e.server.url), ...(e.server.variants ? { variants: e.server.variants.map((v) => ({ id: v.id, name: v.name, path: where(v.url).path })) } : {}) } } : {}),
      ...(e.auth ? { auth: e.auth.kind === 'none' ? { kind: 'none' as const } : { kind: 'oauth' as const, client: typeof e.auth.client === 'string' ? e.auth.client : ('public' as const), ...(e.auth.scopes ? { scopes: e.auth.scopes } : {}) } } : {}),
      ...(e.auth?.kind === 'oauth' && e.auth.redirectPorts ? { redirectPorts: e.auth.redirectPorts } : {}),
      ...(e.auth?.kind === 'oauth' && e.auth.byo ? { byo: true } : {}),
      ...(rec?.oauth?.scope ? { grantedScopes: rec.oauth.scope.split(/\s+/).filter(Boolean) } : {}),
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
  if (rec.integration) { try { ctx.inbox.retract(lapseId(rec.id)) } catch { /* no notice */ } } // its link would point at a service that is gone
  const e = rec.integration && listFor(ctx).find((x) => x.id === rec.integration!.id)
  if (e) ensurePlaceholder(ctx, e)
})

/** The entry decides the client; the request never does (except a bring-your-own app's typed id and secret). Real services use DCR until the owner hosts a CIMD document (D2). */
export function strategyOf(e: Entry): Strategy | undefined {
  if (e.auth?.kind !== 'oauth') return undefined
  const c = e.auth.client
  return typeof c === 'object' ? { kind: 'public', clientId: c.public } : { kind: c }
}
const policyOf = (e: Entry) => ({ ...(strategyOf(e) ? { strategy: strategyOf(e) } : {}), ...(e.auth?.kind === 'oauth' && e.auth.scopes?.length ? { scopes: e.auth.scopes } : {}) })
clientPolicy((ctx, id) => { const e = listFor(ctx).find((x) => x.id === id); return e ? policyOf(e) : undefined })
const byoOf = (e: Entry) => (e.auth?.kind === 'oauth' ? e.auth.byo : undefined)
const entryOf = (ctx: Ctx, rec: McpServer): Entry | undefined => (rec.integration ? listFor(ctx).find((x) => x.id === rec.integration!.id) : undefined)

// ---- lifecycle: lapse notice, account label ----
const lapseId = (id: string) => `integration-lapse:${id}`
onLapse((ctx, rec) => {
  if (!rec.integration) return
  const name = rec.name
  try { ctx.inbox.publish({ id: lapseId(rec.id), pluginId: 'integrations', agentId: '', kind: 'info', title: `${name} needs you to sign in again`, summary: 'Open Settings > Integrations to sign in.', href: `settings:integrations/${rec.id}`, actionable: false }) } catch (e) { log.warn('integrations', `lapse notice failed: ${errMsg(e).slice(0, 100)}`) }
  void push(ctx, 'owner', { title: 'Tabs', message: `${name} needs you to sign in again` }).catch(() => {}) // best effort; the result is ignored
})
onSignedIn((ctx, rec) => {
  if (!rec.integration) return
  try { ctx.inbox.retract(lapseId(rec.id)) } catch { /* nothing to clear */ }
  return integrationAccount(ctx, rec.id)
})

const textOfResult = (r: { content?: unknown }): string => (Array.isArray(r.content) ? (r.content as { type?: string; text?: string }[]).filter((p) => p.type === 'text').map((p) => p.text ?? '').join(' ') : '')
export const accountLimits = { ms: 10_000 }
/**
 * After a sign-in, read the account name once with the entry's read-only account tool when the token response gave none. Runs outside any turn: the session and
 * one raw call with a fixed empty input, never through the Bot's tool pipeline (no card, no taint, no model context). Only the cleaned label is kept; the audit row has no text.
 */
export async function integrationAccount(ctx: Ctx, id: string): Promise<void> {
  const rec = servers(ctx).get(id)
  const e = rec && entryOf(ctx, rec)
  const tool = e?.account?.tool
  if (!rec?.oauth || !tool || rec.oauth.account) return
  let ok = false
  try {
    if (!rec.tools.some((t) => t.name === tool)) throw new Error('the account tool is not offered')
    const client = await session(ctx, id)
    const r = await callRaw(client, { name: tool, arguments: {} }, { timeout: accountLimits.ms, signal: AbortSignal.timeout(accountLimits.ms) })
    const label = r.isError ? '' : cleanLabel(textOfResult(r))
    const cur = servers(ctx).get(id)
    if (label && cur?.oauth && !cur.oauth.account) { servers(ctx).put({ ...cur, oauth: { ...cur.oauth, account: { label } } }); ok = true }
  } catch (err) { log.warn('integrations', `account read for ${id} failed: ${errMsg(err).slice(0, 100)}`) }
  ctx.audit.log('integration_account_read', undefined, { id, tool, ok })
}

/** Disconnect: revoke at the vendor, delete tokens and client and the record, keep the placeholder and the Bots' toggles, drop the tool policy. */
export async function disconnectIntegration(ctx: Ctx, id: string): Promise<{ revoked: boolean; why?: string; wording: 'revoked' | 'removed' }> {
  const rec = servers(ctx).get(id)
  if (!rec?.integration || rec.integration.id !== id) throw new HttpError(404, 'No such connected service')
  const { revoke } = await forget(ctx, id, { keepBots: true })
  const revoked = revoke?.revoked === true
  const why = revoke && !revoke.revoked ? revoke.why : undefined
  ctx.audit.log('integration_disconnected', undefined, { id, revoked, ...(why ? { why } : {}) })
  return { revoked, ...(why ? { why } : {}), wording: revoked ? 'revoked' : 'removed' }
}

/** The Slack-style app manifest, rendered: the placeholder becomes the loopback redirect URLs, user scopes come from the entry. No secret is in it. */
export function renderManifest(e: Entry): { manifest: unknown; consoleUrl: string; redirectUrls: string[] } | undefined {
  const byo = byoOf(e)
  if (!byo || e.auth?.kind !== 'oauth') return undefined
  const redirectUrls = (e.auth.redirectPorts ?? []).map((p) => `http://127.0.0.1:${p}/callback`)
  const walk = (v: unknown): unknown => (Array.isArray(v) ? v.flatMap((x) => (x === '{{redirect_urls}}' ? redirectUrls : [walk(x)])) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v)
  const m = walk(byo.manifest) as Record<string, Record<string, unknown>>
  if (m.oauth_config && e.auth.scopes?.length) m.oauth_config.scopes = { user: e.auth.scopes }
  return { manifest: m, consoleUrl: byo.consoleUrl, redirectUrls }
}

/** Daily: refresh idle sign-ins that are getting old so a rotating refresh token does not lapse. Never calls a tool; skips what is off; one at a time. */
export const keepAlive = { jitterMs: 2000 }
export async function keepAliveRun(ctx: Ctx, signal: AbortSignal): Promise<void> {
  for (const rec of servers(ctx).list()) {
    if (signal.aborted) return
    if (!rec.integration || !rec.oauth || rec.oauth.needs || ctx.plugins.isOff(pluginId(rec.id))) continue
    if (!refreshDue(ctx, rec)) continue
    if (keepAlive.jitterMs) await new Promise<void>((r) => { const t = setTimeout(r, Math.random() * keepAlive.jitterMs); signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) })
    if (signal.aborted) return
    try { await bearer(ctx, rec.id, true) } catch (e) { log.warn('integrations', `keep-alive for ${rec.id}: ${errMsg(e).slice(0, 100)}`) } // a refused refresh already marked the lapse
  }
}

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

/**
 * The review step of a catalog connection, with each tool's class (the entry's own table, then the name's leading verb) and the scopes the sign-in asks for. Additive: the generic
 * Add dialog never sees them. Annotations are not available before approval, so a tool the entry does not list as a read shows as a change; after approval the stored hints may relax that.
 */
export function withClasses(e: Entry, r: Record<string, unknown>): Record<string, unknown> {
  const tools = Array.isArray(r.tools) ? (r.tools as { name: string; description: string }[]).map((t) => ({ ...t, class: classify({ name: t.name }, { table: tableOf(e), trustHints: e.tools?.trustReadOnlyHints === true }) })) : r.tools
  const scopes = e.auth?.kind === 'oauth' ? e.auth.scopes : undefined
  return { ...r, tools, ...(scopes?.length ? { scopes } : {}) }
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
      const pol = policyOf(e)
      // Only a bring-your-own app reads the typed client id and secret from the request.
      for (const k of ['step', 'ticket', 'hash', 'redirectUri', 'code', 'state', 'iss', 'error', ...(pol.strategy?.kind === 'byo' ? ['clientId', 'clientSecret'] : [])]) if (k in input) keep[k] = input[k]
      const ports = e.auth?.kind === 'oauth' ? e.auth.redirectPorts : undefined
      const r = await connectRemote(c, { name: e.name, url, input: keep, integration: { id: e.id, ...(variant ? { variant } : {}) }, ...pol, ...(ports?.length ? { ports } : {}) })
      return r.step === 'review' ? withClasses(e, r) : r
    },
    async disconnect() { /* nothing is connected */ },
  }
}

/** Register the card unless a stored server already holds the id (a hand-added one at another URL, or the connection itself). */
function ensurePlaceholder(ctx: Ctx, e: Entry): void {
  if (!e.server || (e.needs && !(e.needs === 'vendor-app' && byoOf(e)))) return // a bring-your-own entry is connectable; other `needs` entries stay listed only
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
  jobs: [{ id: 'integration-keepalive', every: 24 * 3_600_000, run: keepAliveRun }],
  migrate(ctx) { migrateWith(ctx, entries(ctx)) },
  routes(app, ctx) {
    const list = entries(ctx)
    const connected = (id: string): McpServer => {
      const rec = servers(ctx).get(id)
      if (!rec?.integration || rec.integration.id !== id) throw new HttpError(404, 'No such connected service')
      return rec
    }
    // Disconnect (owner only; the UI asks first and sends `confirm: true`, the server refuses without it).
    app.post('/api/integrations/:id/disconnect', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const id = c.req.param('id')
      const body = (await c.req.json().catch(() => ({}))) as { confirm?: unknown }
      connected(id)
      if (body.confirm !== true) throw new HttpError(400, 'Confirm the disconnect first')
      const r = await disconnectIntegration(ctx, id)
      const docs = list.find((e) => e.id === id)?.docs
      return c.json({ ok: true, ...r, ...(docs ? { docs } : {}) })
    })
    // Try the connection again: closes the session and opens a new one; nothing else changes.
    app.post('/api/integrations/:id/retry', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const id = c.req.param('id')
      connected(id)
      await closeSession(ctx, id)
      await session(ctx, id).catch(() => {}) // the outcome is read back from the reach record
      const m = ctx.plugins.get(pluginId(id))
      const rc = reachOf(ctx, id)
      return c.json({ ok: true, state: m ? ctx.plugins.status(m).state : 'error', reachable: rc?.ok !== false, ...(rc && !rc.ok ? { reachClass: rc.cls } : {}) })
    })
    // The app manifest the owner pastes into the vendor's own "create app" page (bring-your-own-app entries only).
    app.get('/api/integrations/:id/manifest', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const e = list.find((x) => x.id === c.req.param('id'))
      const r = e && renderManifest(e)
      if (!r) throw new HttpError(404, 'No app manifest for this service')
      return c.json(r)
    })
    // A read only: a device sees which services exist, the endpoints and scopes belong to the owner.
    app.get('/api/integrations', (c) => {
      const owner = appOwner((c as unknown as { get(k: string): unknown }).get('principal') as Principal | undefined)
      return c.json({ items: items(ctx, owner, list) } satisfies IntegrationsResponse)
    })
  },
}
export default integrations
