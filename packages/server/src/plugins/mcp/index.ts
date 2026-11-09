import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { checkUrl, diffTools, hashTools, manifestFor, peek, sealToken, servers, shown, session, slug, closeAll, type McpServer } from './servers.js'

const name = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > 60) throw new HttpError(400, 'Give the server a name (at most 60 characters)')
  return s
}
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
  collections: ['mcp_servers'],
  routes(app, ctx) {
    // Owner-only detail for the Apps page: never includes the token.
    app.get('/api/apps/mcp/servers/:id', (c) => {
      const r = servers(ctx).get(c.req.param('id'))
      if (!r) throw new HttpError(404, 'No such MCP server')
      return c.json({ url: shown(r.url), ...(r.lastConnectedAt ? { lastConnectedAt: r.lastConnectedAt } : {}), ...(r.skipped?.length ? { skipped: r.skipped } : {}), ...(r.pending ? { diff: diffTools(r.tools, r.pending.tools) } : {}) })
    })
  },
  async connect(ctx, input) {
    const n = name(input.name)
    const url = checkUrl(input.url).toString()
    const tok = token(input.token)
    let tools
    const skipped: string[] = []
    try { tools = await peek(url, tok, skipped) } catch (e) { throw new HttpError(400, `Could not connect: ${e instanceof Error ? e.message : String(e)}`) }
    const hash = hashTools(tools)
    if (input.step !== 'approve') return { step: 'review', name: n, url, ...(skipped.length ? { skipped } : {}), tools: tools.map((t) => ({ name: t.name, description: t.description })), hash }
    // approve: only what the owner reviewed gets stored
    if (hash !== input.hash) throw new HttpError(400, 'The server changed its tools while you were reviewing: connect again.')
    const taken = new Set(servers(ctx).list().map((s) => s.id))
    const base = slug(n)
    let id = base
    for (let i = 2; taken.has(id); i++) id = `${base}-${i}`
    const rec: McpServer = { id, name: n, url, ...(tok ? { token: sealToken(ctx, tok) } : {}), hash, tools, ...(skipped.length ? { skipped } : {}), lastConnectedAt: Date.now() }
    servers(ctx).put(rec)
    ctx.plugins.register(manifestFor(ctx, rec))
    ctx.audit.log('mcp_added', undefined, { id, url: shown(url), tools: tools.map((t) => t.name), hash })
    return { step: 'done', id }
  },
  // Rebuild one runtime manifest per stored server (recover() runs this before HTTP serves).
  migrate(ctx) {
    for (const r of servers(ctx).list()) ctx.plugins.register(manifestFor(ctx, r))
  },
  // After boot: check each server against its pin in the background (never blocks startup).
  start(ctx) {
    // never-connected package servers and servers of a package that is off are not contacted until the owner says so
    for (const r of servers(ctx).list()) if (r.hash && !(r.source && ctx.plugins.isOff(r.source))) void session(ctx, r.id).catch(() => {})
    return () => void closeAll(ctx)
  },
}
export default mcp
