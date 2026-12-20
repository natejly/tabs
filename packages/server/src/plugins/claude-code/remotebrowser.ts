import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context, Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { hostOf } from './browsermcp.js'
import { liveRec } from './runner.js'

/**
 * The Bot browser for a coding session that runs on ANOTHER computer (P77, remote-devices-26). The session's browser tool lives in a loopback MCP host on this server, which the other
 * computer's claude cannot reach. When the owner sets "Address other computers use to reach this server" (Browser settings, empty = off), that claude gets this route as its MCP
 * address instead: it proxies, byte for byte, to the session's own host and accepts only that session's random bearer. The host's own gate decides every call (cards, site allowlist),
 * exactly as for a local session. Unverified: it has only run against fakes.
 */
import { PATH, remoteBase } from './remoteurl.js'

/** The mcpServers entry for a remote session, or none while the switch is off or the session has no host. The bearer is in the remote claude's argv (the daemon strips BOATHOUSE_ and TOKEN env on the way): it is that session's random token, good only on this route and only while the session lives. */
export function remoteServers(ctx: Ctx, sid: string): Record<string, { type: 'http'; url: string; headers: Record<string, string> }> {
  const base = remoteBase(ctx)
  const h = hostOf(ctx, sid)
  return base && h ? { boathouse: { type: 'http', url: `${base}${PATH}${encodeURIComponent(sid)}`, headers: { Authorization: `Bearer ${h.token}` } } } : {}
}

const digest = (s: string) => createHash('sha256').update(s).digest()
const KEEP_REQ = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']
const KEEP_RES = ['content-type', 'mcp-session-id', 'cache-control']

/** Public (it checks its own bearer): mounted before the owner token. */
export function remoteMcpRoutes(app: Hono, ctx: Ctx): void {
  const handle = async (c: Context): Promise<Response> => {
    if (!remoteBase(ctx) || ctx.plugins.isOff('claude-code') || ctx.settings.get().halted) return c.body(null, 404)
    if (c.req.header('origin') !== undefined) return c.json({ error: 'Browser origins are refused' }, 403)
    const sid = c.req.param('sid') ?? ''
    const host = hostOf(ctx, sid)
    const given = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1] ?? ''
    if (!host || !liveRec(ctx, sid)?.remote || !timingSafeEqual(digest(given), digest(host.token))) return c.json({ error: 'unauthorized' }, 401)
    const headers = new Headers({ authorization: `Bearer ${host.token}` })
    for (const k of KEEP_REQ) { const v = c.req.header(k); if (v) headers.set(k, v) }
    const post = c.req.method === 'POST'
    const r = await fetch(`http://127.0.0.1:${host.port}/mcp`, { method: c.req.method, headers, ...(post ? { body: await c.req.arrayBuffer() } : {}), signal: c.req.raw.signal }).catch(() => undefined)
    if (!r) return c.json({ error: 'The session is not reachable' }, 502)
    const out = new Headers()
    for (const k of KEEP_RES) { const v = r.headers.get(k); if (v) out.set(k, v) }
    return new Response(r.body, { status: r.status, headers: out })
  }
  app.all(`${PATH}:sid`, handle)
}
