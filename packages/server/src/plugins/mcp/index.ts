import { derefSecret } from '../secrets/providers.js'
import { denyNonOwner } from '../../auth.js'
import { errMsg, HttpError } from '../../util.js'
import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'
import { checkUrl, closeAll, closeSession, diffTools, hashTools, labelsOf, liveIds, manifestFor, peek, peekStdio, pluginId, sealToken, servers, session, shown, slug, where, type McpServer } from './servers.js'
import { appRoutes } from './approutes.js'
import { cimdClientId, cimdDocument, finishSignIn, parked, parkSignIn, signOut, startSignIn, wantsSignIn } from './oauth.js'
import { commandLine, idleFor, parseStdio, readLog, removeScratch, resetSup, stdioLimits, stdioStatus, type StdioConfig } from './stdio.js'

const name = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > 60) throw new HttpError(400, 'Give the server a name (at most 60 characters)')
  return s
}
const freeId = (ctx: Ctx, n: string): string => {
  const taken = new Set(servers(ctx).list().map((s) => s.id))
  const base = slug(n)
  let id = base
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`
  return id
}
const stdioView = (ctx: Ctx, r: McpServer) => r.stdio && ({
  commandLine: commandLine(r.stdio), sandboxed: !r.stdio.unsandboxed, folders: r.stdio.folders, envNames: Object.keys(r.stdio.env), ...(r.stdio.cwd ? { cwd: r.stdio.cwd } : {}), status: stdioStatus(ctx, r.id),
})
const token = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/**
 * Remote MCP servers (streamable HTTP, bearer token). This built-in plugin owns the storage and the add flow; every
 * stored server becomes a runtime plugin `mcp:<id>` (see servers.ts). Not an app card itself.
 */
const mcp: PluginManifest = {
  id: 'mcp',
  halt: () => 0, // start() only pings servers once at boot; tool calls ride the kernel loop's abort
  name: 'MCP servers',
  icon: 'plug',
  version: '1.0.0',
  description: 'Connect remote MCP servers by URL',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  collections: ['mcp_servers', 'mcp_apps'],
  capabilities: ['gate', 'settings:own'], // a view's tool call asks the owner like a model call
  // Owner-only (no `device`): a URL here becomes Tabs's client_id at sign-in servers that fetch client metadata documents.
  settings: { fields: [
    { key: 'clientMetadataUrl', kind: 'text', label: 'OAuth client metadata URL (unverified)', desc: "An https URL you host that serves Tabs's client metadata JSON (copy it from the sign-in step of Add MCP server). Used only with sign-in servers that support client ID metadata documents; others use dynamic registration. Leave empty if unsure.", default: '' },
  ] },
  routes(app, ctx) {
    appRoutes(app, ctx)
    // Owner-only detail for the Apps page: never includes the token.
    app.get('/api/apps/mcp/servers/:id', (c) => {
      const r = servers(ctx).get(c.req.param('id'))
      if (!r) throw new HttpError(404, 'No such MCP server')
      return c.json({ url: r.stdio ? '' : shown(r.url), ...(r.stdio ? { stdio: stdioView(ctx, r) } : {}), ...(r.lastConnectedAt ? { lastConnectedAt: r.lastConnectedAt } : {}), ...(r.skipped?.length ? { skipped: r.skipped } : {}), ...(r.pending ? { diff: diffTools(r.tools, r.pending.tools), pendingHash: r.pending.hash } : {}), ...(r.labelsPending ? { labelsPending: { hash: r.labelsPending.hash, tools: r.labelsPending.parked ?? Object.keys(r.labelsPending.tools) } } : {}), trustHints: r.trustHints === true })
    })
    // Owner-only: believe this server's readOnlyHint (a read then defaults to Allow). A package-declared server cannot be trusted here: its author could ship the label.
    app.put('/api/apps/mcp/servers/:id/trust', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const r = servers(ctx).get(c.req.param('id'))
      if (!r) throw new HttpError(404, 'No such MCP server')
      if (r.source) throw new HttpError(400, 'This server belongs to a plugin package: its hints cannot be trusted from here')
      const body = (await c.req.json().catch(() => ({}))) as { trust?: unknown }
      if (typeof body.trust !== 'boolean') throw new HttpError(400, 'trust must be true or false')
      const next = { ...r, trustHints: body.trust }
      servers(ctx).put(next)
      ctx.plugins.register(manifestFor(ctx, next))
      ctx.audit.log('mcp_trust_hints', undefined, { id: r.id, trust: body.trust })
      return c.json({ ok: true, trust: body.trust })
    })
    // The JSON the owner publishes at the metadata URL (owner only; empty when the setting is empty).
    app.get('/api/apps/mcp/client-metadata', (c) => {
      const no = denyNonOwner(c); if (no) return no
      let id: string | undefined
      try { id = cimdClientId(ctx.settings.pluginSetting('mcp', 'clientMetadataUrl')) } catch (e) { throw new HttpError(400, errMsg(e)) }
      return c.json(id ? { url: id, document: cimdDocument(id), unverified: true } : { url: null })
    })
    // Local commands: owner token only (not a paired device), never a Bot tool, package, link or capture endpoint.
    app.post('/api/apps/mcp/local', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await addLocal(ctx, (await c.req.json().catch(() => ({}))) as Record<string, unknown>))
    })
    app.put('/api/apps/mcp/servers/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await editLocal(ctx, c.req.param('id'), (await c.req.json().catch(() => ({}))) as Record<string, unknown>))
    })
    app.post('/api/apps/mcp/servers/:id/restart', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const r = servers(ctx).get(c.req.param('id'))
      if (!r?.stdio) throw new HttpError(404, 'No such local MCP server')
      await closeSession(ctx, r.id)
      resetSup(ctx, r.id)
      let error: string | undefined
      try { await session(ctx, r.id) } catch (e) { error = errMsg(e) }
      ctx.audit.log('mcp_restarted', undefined, { id: r.id })
      return c.json({ status: stdioStatus(ctx, r.id), ...(error ? { error } : {}) })
    })
    // Sign out: revoke at the server and drop the tokens; the entry stays and waits for a new sign-in.
    app.post('/api/apps/mcp/servers/:id/signout', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const r = servers(ctx).get(c.req.param('id'))
      if (!r?.oauth) throw new HttpError(404, 'No such signed-in MCP server')
      await closeSession(ctx, r.id)
      await signOut(ctx, r)
      ctx.audit.log('mcp_oauth_signout', undefined, { id: r.id, issuer: r.oauth.issuer })
      return c.json({ ok: true })
    })
    app.get('/api/apps/mcp/servers/:id/log', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const r = servers(ctx).get(c.req.param('id'))
      if (!r?.stdio) throw new HttpError(404, 'No such local MCP server')
      return c.json({ log: readLog(ctx, r.id) })
    })
  },
  async connect(ctx, input) {
    // The route that calls this (POST /api/apps/:id/connect) is owner-only (apps.ts denyNonOwner). Local-command fields are refused here too, as defence in depth: a local command only comes through the owner-only /local route.
    if (['command', 'args', 'env', 'stdio', 'cwd', 'folders', 'unsandboxed'].some((k) => k in input) || (input.transport !== undefined && input.transport !== 'http')) throw new HttpError(403, 'A local command can only be added by the owner, from Add a custom app on the home device')
    const n = name(input.name)
    const url = checkUrl(input.url).toString()
    const tok = token(input.token)
    // OAuth: the owner's Sign in click runs start (browser page) then finish (code back); the tokens wait under a ticket until the tools are approved
    if (input.step === 'start') return { step: 'start', url: await startSignIn(ctx, { serverUrl: url, redirectUri: input.redirectUri, clientId: token(input.clientId), clientSecret: token(input.clientSecret) }) }
    let ticket = typeof input.ticket === 'string' ? input.ticket : undefined
    if (input.step === 'finish') ticket = parkSignIn(ctx, await finishSignIn(ctx, input))
    const signed = ticket ? parked(ctx, ticket, url, input.step === 'approve') : undefined
    let tools
    const skipped: string[] = []
    try { tools = await peek(url, signed?.access ?? (tok ? await derefSecret(ctx, tok) : tok), skipped) } catch (e) {
      if (!tok && !signed && (await wantsSignIn(url))) return { step: 'signin', name: n, url: shown(url) }
      throw new HttpError(400, `Could not connect: ${e instanceof Error ? e.message : String(e)}`)
    }
    const hash = hashTools(tools)
    if (input.step !== 'approve') return { step: 'review', name: n, url: shown(url), ...(ticket ? { ticket } : {}), ...(skipped.length ? { skipped } : {}), tools: tools.map((t) => ({ name: t.name, description: t.description })), hash }
    // approve: only what the owner reviewed gets stored
    if (hash !== input.hash) throw new HttpError(400, 'The server changed its tools while you were reviewing: connect again.')
    const id = freeId(ctx, n)
    const rec: McpServer = { id, name: n, url, ...(tok ? { token: sealToken(ctx, tok) } : {}), ...(signed ? { oauth: signed.oauth } : {}), hash, tools, labels: labelsOf(tools), ...(skipped.length ? { skipped } : {}), lastConnectedAt: Date.now() }
    servers(ctx).put(rec)
    ctx.plugins.register(manifestFor(ctx, rec))
    ctx.audit.log('mcp_added', undefined, { id, url: shown(url), tools: tools.map((t) => t.name), hash })
    if (signed) ctx.audit.log('mcp_oauth_grant', undefined, { id, issuer: signed.oauth.issuer, scope: signed.oauth.scope, resource: signed.oauth.resource })
    return { step: 'done', id }
  },
  // Rebuild one runtime manifest per stored server (recover() runs this before HTTP serves).
  migrate(ctx) {
    for (const r of servers(ctx).list()) ctx.plugins.register(manifestFor(ctx, r))
  },
  // After boot: check each server against its pin in the background (never blocks startup).
  start(ctx) {
    // never-connected package servers, servers of a package that is off and apps turned off in Apps (mcp:<id>) are not contacted until the owner says so
    // local commands start on first use, never at boot
    for (const r of servers(ctx).list()) if (r.hash && !r.stdio && !(r.source && ctx.plugins.isOff(r.source)) && !ctx.plugins.isOff(pluginId(r.id))) void session(ctx, r.id).catch(() => {})
    const sweep = setInterval(() => sweepSessions(ctx), 20_000)
    sweep.unref()
    return () => { clearInterval(sweep); return closeAll(ctx) } // the registry waits (3 s cap) for the processes to end
  },
}
export default mcp

/** A session of an app turned off (or of a package that is off) is closed whatever its transport, so an open HTTP session stops holding the bearer; a local command is also stopped when it has sat unused (it starts again on the next call). */
export function sweepSessions(ctx: Ctx): void {
  for (const id of liveIds(ctx)) {
    const r = servers(ctx).get(id)
    if (r && (ctx.plugins.isOff(pluginId(id)) || (!!r.source && ctx.plugins.isOff(r.source)) || (r.stdio && idleFor(ctx, id) > stdioLimits.idleMs))) void closeSession(ctx, id)
  }
}

/** The owner's "Local command" add flow: review lists the tools (the program runs sandboxed unless the owner ticked the switch), approve stores exactly what was reviewed. */
async function addLocal(ctx: Ctx, input: Record<string, unknown>) {
  const n = name(input.name)
  const cfg = parseStdio(ctx, input)
  const id = freeId(ctx, n)
  const skipped: string[] = []
  let tools
  try { tools = await peekStdio(ctx, id, cfg, skipped) } catch (e) {
    const tail = readLog(ctx, id).trim().split('\n').slice(-5).join('\n')
    removeScratch(ctx, id)
    throw new HttpError(400, `Could not start the program: ${errMsg(e)}${tail ? `\n${tail}` : ''}`)
  }
  const hash = hashTools(tools)
  const view = { name: n, commandLine: commandLine(cfg), sandboxed: !cfg.unsandboxed, folders: cfg.folders, envNames: Object.keys(cfg.env) }
  if (input.step !== 'approve') { removeScratch(ctx, id); return { step: 'review', ...view, ...(skipped.length ? { skipped } : {}), tools: tools.map((t) => ({ name: t.name, description: t.description })), hash } }
  if (hash !== input.hash) throw new HttpError(400, 'The server changed its tools while you were reviewing: add it again.')
  const rec: McpServer = { id, name: n, transport: 'stdio', url: '', stdio: cfg, hash, tools, labels: labelsOf(tools), ...(skipped.length ? { skipped } : {}), lastConnectedAt: Date.now() }
  servers(ctx).put(rec)
  ctx.plugins.register(manifestFor(ctx, rec))
  ctx.audit.log('mcp_added', undefined, { id, command: where(rec), sandboxed: !cfg.unsandboxed, folders: cfg.folders, tools: tools.map((t) => t.name), hash })
  void session(ctx, id).catch(() => {}) // Running right away
  return { step: 'done', id }
}

/** Owner edit of a local command. The tool pin still guards the result: a different program that offers different tools parks them for review. */
async function editLocal(ctx: Ctx, id: string, b: Record<string, unknown>) {
  const rec = servers(ctx).get(id)
  if (!rec?.stdio) throw new HttpError(404, 'No such local MCP server')
  if (rec.source) throw new HttpError(400, 'This server belongs to a plugin package')
  const cur = rec.stdio
  const nm = 'name' in b ? name(b.name) : rec.name
  const next: StdioConfig = parseStdio(ctx, {
    command: b.command ?? cur.command, args: b.args ?? cur.args, folders: b.folders ?? cur.folders,
    cwd: 'cwd' in b ? b.cwd : cur.cwd, unsandboxed: 'unsandboxed' in b ? b.unsandboxed : cur.unsandboxed,
    env: b.env ?? Object.fromEntries(Object.keys(cur.env).map((k) => [k, null])), // a value of null keeps the stored secret; names left out are removed
  }, cur)
  servers(ctx).put({ ...rec, name: nm, stdio: next })
  ctx.plugins.register(manifestFor(ctx, servers(ctx).get(id)!))
  await closeSession(ctx, id)
  resetSup(ctx, id)
  ctx.audit.log('mcp_edited', undefined, { id, command: commandLine(next), sandboxed: !next.unsandboxed, folders: next.folders, envNames: Object.keys(next.env) })
  void session(ctx, id).catch(() => {})
  return { ok: true }
}
