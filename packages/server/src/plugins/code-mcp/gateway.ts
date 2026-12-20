import crypto from 'node:crypto'
import type { Hono } from 'hono'
import { isLoopback } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { rememberSecret } from '../../redact.js'
import { errMsg } from '../../util.js'
import { bearer, needsOwner } from '../mcp/oauth.js'
import { approved, lookupEnv, shareOn, store, warmEnv, warmCodeMcpRefs, wireOf, type CodeMcp, type Wire } from './model.js'

/**
 * The MCP gateway (Labs, off by default; T3's `/mcp/up/<name>`): Tabs holds the sign-in and the stored headers of a URL server and the coding agent talks to
 * `http://127.0.0.1:<port>/mcp/up/<name>` instead, so no upstream token ever lands in an agent config (and an agent without OAuth support still gets the server).
 * The agent's config holds only a gateway token: HMAC(boot secret, session id + server name), good for that one server in that one session, gone at the next server start.
 * The route refuses a non-loopback peer, a browser (any Origin), a Host that is not loopback, a bad token, a server that is not approved, and more than `limits.perMinute` calls a minute per token.
 */
export const limits = { perMinute: 300, maxBody: 4 * 1024 * 1024, upstreamMs: 10 * 60_000 }
const secrets = new CtxWeakMap<{ key: Buffer; calls: Map<string, number[]> }>()
const state = (ctx: Ctx) => secrets.get(ctx) ?? secrets.set(ctx, { key: crypto.randomBytes(32), calls: new Map() }).get(ctx)!
export const gatewayOn = (ctx: Ctx): boolean => ctx.settings.pluginSetting('code-mcp', 'gateway') === true
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i

const mac = (ctx: Ctx, sid: string, name: string): string => crypto.createHmac('sha256', state(ctx).key).update(`${sid}\n${name}`).digest('hex').slice(0, 40)
/** The token a session's config carries for one server. */
export function mintToken(ctx: Ctx, sid: string, name: string): string {
  const t = `${sid}.${mac(ctx, sid, name)}`
  rememberSecret(t)
  return t
}
/** The session id the token was made for, or undefined when it is not a token for this server. */
export function checkToken(ctx: Ctx, token: string | undefined, name: string): string | undefined {
  const i = token?.lastIndexOf('.') ?? -1
  if (!token || i < 1) return undefined
  const want = Buffer.from(mac(ctx, token.slice(0, i), name)), got = Buffer.from(token.slice(i + 1))
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? token.slice(0, i) : undefined
}
/** What a session's config gets for a URL server while the gateway is on. */
export const gatewayWire = (ctx: Ctx, name: string, sid: string): Wire => ({ type: 'http', url: `http://127.0.0.1:${ctx.cfg.port}/mcp/up/${encodeURIComponent(name)}`, headers: { Authorization: `Bearer ${mintToken(ctx, sid, name)}` } })

/** Sliding one-minute window per token; false = over the limit. */
export function allow(ctx: Ctx, token: string, now = Date.now()): boolean {
  const m = state(ctx).calls
  const hits = (m.get(token) ?? []).filter((t) => t > now - 60_000)
  if (hits.length >= limits.perMinute) { m.set(token, hits); return false }
  hits.push(now)
  m.set(token, hits)
  if (m.size > 500) for (const [k, v] of m) if (!v.some((t) => t > now - 60_000)) m.delete(k)
  return true
}

const PASS_REQ = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']
const PASS_RES = ['content-type', 'mcp-session-id', 'cache-control'] // www-authenticate is dropped: the agent must not start a sign-in of its own against the upstream

export function gatewayRoutes(app: Hono, ctx: Ctx): void {
  app.all('/mcp/up/:name', async (c) => {
    const deny = (status: 400 | 401 | 403 | 404 | 413 | 429 | 502, error: string, audit?: string) => {
      if (audit) void ctx.audit.log('code_mcp_gateway_denied', undefined, { reason: audit, name: c.req.param('name').slice(0, 60) })
      return c.json({ error }, status)
    }
    if (!gatewayOn(ctx) || !shareOn(ctx)) return deny(404, 'The MCP gateway is off')
    if (!isLoopback(c)) return deny(403, 'The MCP gateway answers only on this computer', 'not-loopback')
    if (c.req.header('origin') !== undefined) return deny(403, 'The MCP gateway is not for web pages', 'origin')
    if (!LOCAL_HOST.test(c.req.header('host') ?? '')) return deny(403, 'Unexpected Host', 'host')
    if (!['POST', 'GET', 'DELETE'].includes(c.req.method)) return deny(400, 'Not an MCP request')
    const name = c.req.param('name')
    const token = c.req.header('authorization')?.replace(/^Bearer /, '')
    if (!checkToken(ctx, token, name)) return deny(401, 'unauthorized', 'bad-token')
    if (!allow(ctx, token!)) return deny(429, 'Too many calls: slow down')
    const r = store(ctx).list().find((x) => x.name === name && x.type === 'http')
    if (!r || !approved(r)) return deny(404, 'No such approved server')
    const len = Number(c.req.header('content-length') ?? 0)
    if (len > limits.maxBody) return deny(413, 'Request body too large')
    const body = c.req.method === 'POST' ? await c.req.arrayBuffer() : undefined
    if (body && body.byteLength > limits.maxBody) return deny(413, 'Request body too large')
    try {
      const res = await forward(ctx, r, c.req.method, c.req.raw.headers, body, c.req.raw.signal)
      const h = new Headers()
      for (const k of PASS_RES) { const v = res.headers.get(k); if (v) h.set(k, v) }
      return new Response(res.body, { status: res.status, headers: h })
    } catch (e) { return deny(502, errMsg(e).slice(0, 300)) }
  })
}

/** One request to the upstream with its own stored headers and (refreshed) OAuth token. A redirect is never followed: the token must not be bounced elsewhere. */
async function forward(ctx: Ctx, r: CodeMcp, method: string, inHeaders: Headers, body: ArrayBuffer | undefined, signal: AbortSignal): Promise<Response> {
  await warmEnv(); await warmCodeMcpRefs(ctx)
  const w = wireOf(ctx, { ...r, oauth: undefined, signInNeeded: false }, lookupEnv()) // the stored headers and the expanded URL, with no gateway and no token
  if (!w.wire || w.wire.type !== 'http') throw new Error(w.why ?? 'This server cannot start')
  const why = r.oauth ? needsOwner(r as never) : undefined
  if (why) throw new Error(`${r.name}: ${why}`)
  const send = async (force: boolean): Promise<Response> => {
    const h = new Headers(w.wire!.type === 'http' ? w.wire!.headers : {})
    for (const k of PASS_REQ) { const v = inHeaders.get(k); if (v) h.set(k, v) }
    if (r.oauth) h.set('Authorization', `Bearer ${await bearer(ctx, r.id, force)}`)
    const res = await fetch((w.wire as Extract<Wire, { type: 'http' }>).url, { method, headers: h, ...(body ? { body } : {}), redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(limits.upstreamMs)]) })
    if (res.status >= 300 && res.status < 400) { void res.body?.cancel(); throw new Error('The server answered with a redirect, which the gateway does not follow') }
    return res
  }
  let res = await send(false)
  if (res.status === 401 && r.oauth) { void res.body?.cancel(); res = await send(true) }
  return res
}
