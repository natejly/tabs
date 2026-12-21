// Shared test kit for the MCP integrations packages: a fake streamable-HTTP MCP server and a fake OAuth authorization server.
// Loopback only, no real host and no real sign-in. Imported by tests, never by product code.
import { createHash, randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer as SdkServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

export interface KitTool {
  name: string
  description: string
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean; title?: string }
  run?: (a: Record<string, unknown>) => string | Promise<string>
  fail?: boolean
}
export interface FakeMcpOpts {
  tools: KitTool[]
  /** Static bearer token the server requires; a wrong or missing one gets a 401. */
  auth?: string
  /** 401 with a `WWW-Authenticate` header naming this resource-metadata URL (every unauthenticated request). */
  resourceMetadata?: string
  /** Start failing every request: 'drop' kills the connection, a number answers with that status (changeable later through state.reachFail). */
  reachFail?: 'drop' | number
  /** OAuth-protected: serves its own protected-resource metadata and accepts only access tokens the fake authorization server issued (`fakeOAuthServer().access`). */
  oauth?: { issuer: string; access: Set<string> }
  port?: number
}

const bodyOf = async (req: http.IncomingMessage): Promise<string> => { const c: Buffer[] = []; for await (const x of req) c.push(x as Buffer); return Buffer.concat(c).toString() }
const json = (res: http.ServerResponse, o: unknown, status = 200): void => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o))
async function listen(h: http.RequestListener, port = 0): Promise<{ s: http.Server; port: number }> {
  const s = http.createServer(h)
  await new Promise<void>((r) => s.listen(port, '127.0.0.1', r))
  return { s, port: (s.address() as AddressInfo).port }
}
const shut = (s: http.Server): Promise<void> => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()) })

/** An in-process MCP server over streamable HTTP (stateless). `state.tools` may change between requests; `tools/list` returns the annotations. */
export async function fakeMcpServer(o: FakeMcpOpts) {
  let self = 0
  const state = { tools: o.tools, hits: [] as { auth?: string; method?: string }[], calls: 0, /** Make every request fail: a dropped connection or a status. */ reachFail: o.reachFail as 'drop' | number | undefined, /** Answer 403 insufficient_scope asking for this scope. */ forbid: undefined as string | undefined }
  const { s, port } = await listen(async (req, res) => {
    if (o.oauth && req.url?.startsWith('/.well-known/oauth-protected-resource')) return json(res, { resource: `http://127.0.0.1:${self}/mcp`, authorization_servers: [o.oauth.issuer], scopes_supported: ['mcp:tools'] })
    const raw = await bodyOf(req)
    const body = raw ? JSON.parse(raw) : undefined
    state.hits.push({ auth: req.headers.authorization, method: body?.method })
    if (state.reachFail === 'drop') return void req.socket.destroy()
    if (typeof state.reachFail === 'number') return void res.writeHead(state.reachFail).end('down')
    const tok = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (o.oauth && !(tok && o.oauth.access.has(tok))) return void res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="http://127.0.0.1:${self}/.well-known/oauth-protected-resource/mcp"` }).end('nope')
    const bad = (o.auth && req.headers.authorization !== `Bearer ${o.auth}`) || (o.resourceMetadata && !req.headers.authorization)
    if (bad) return void res.writeHead(401, o.resourceMetadata ? { 'www-authenticate': `Bearer resource_metadata="${o.resourceMetadata}"` } : {}).end('nope')
    if (state.forbid) return void res.writeHead(403, { 'www-authenticate': `Bearer error="insufficient_scope", scope="${state.forbid}"` }).end('scope')
    if (req.method !== 'POST') return void res.writeHead(405).end()
    const mcp = new SdkServer({ name: 'kit', version: '1' })
    for (const t of state.tools) {
      mcp.registerTool(t.name, { description: t.description, inputSchema: { q: z.string().optional() }, ...(t.annotations ? { annotations: t.annotations } : {}) }, async (a: Record<string, unknown>) => {
        state.calls++
        if (t.fail) return { content: [{ type: 'text' as const, text: 'tool exploded' }], isError: true }
        return { content: [{ type: 'text' as const, text: t.run ? await t.run(a) : `ran ${t.name} ${JSON.stringify(a)}` }] }
      })
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { void transport.close(); void mcp.close() })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  }, o.port)
  self = port
  return { url: `http://127.0.0.1:${port}/mcp`, state, close: () => shut(s) }
}

export interface FakeOAuthOpts {
  /** `advertise`: authorization_response_iss_parameter_supported and an `iss` on the redirect. Absent: no `iss` anywhere. */
  iss?: boolean
  /** Advertise client_id_metadata_document_supported (the client_id is then an https URL, recorded in st.clientIds). */
  cimd?: boolean
  /** The revocation endpoint: 'ok' (200, default), a status to answer, or 'none' (not advertised). */
  revoke?: 'ok' | 'none' | number
  /** Extra fields in every token response (team, authed_user, id_token...). */
  tokenExtra?: Record<string, unknown>
}
/** A fake authorization server: discovery, dynamic client registration, authorize (a 302 the caller follows), token with rotating refresh tokens, revoke. */
export async function fakeOAuthServer(o: FakeOAuthOpts = {}) {
  const st = { registered: [] as Record<string, unknown>[], authorizes: [] as URL[], tokens: [] as URLSearchParams[], revoked: [] as string[], clientIds: [] as string[], /** Answer refresh grants with this status instead of a token (503 = down, 400 = refused). */ refreshFail: undefined as number | undefined, extra: o.tokenExtra }
  const codes = new Map<string, { challenge: string; redirect: string; scope: string }>()
  const access = new Set<string>()
  const refresh = new Map<string, { scope: string }>()
  let issuer = ''
  const { s, port } = await listen(async (req, res) => {
    const u = new URL(req.url!, 'http://x')
    if (u.pathname === '/.well-known/oauth-authorization-server') {
      return json(res, {
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, ...(o.revoke === 'none' ? {} : { revocation_endpoint: `${issuer}/revoke` }), registration_endpoint: `${issuer}/register`,
        response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'],
        ...(o.iss ? { authorization_response_iss_parameter_supported: true } : {}),
        ...(o.cimd ? { client_id_metadata_document_supported: true } : {}),
      })
    }
    if (u.pathname === '/register') { const b = JSON.parse(await bodyOf(req)) as Record<string, unknown>; st.registered.push(b); return json(res, { ...b, client_id: `c-${randomUUID()}` }, 201) }
    if (u.pathname === '/authorize') {
      st.authorizes.push(u)
      st.clientIds.push(u.searchParams.get('client_id') ?? '')
      const q = u.searchParams
      const code = `code-${st.authorizes.length}`
      codes.set(code, { challenge: q.get('code_challenge') ?? '', redirect: q.get('redirect_uri') ?? '', scope: q.get('scope') ?? '' })
      const back = new URL(q.get('redirect_uri')!)
      back.searchParams.set('code', code)
      back.searchParams.set('state', q.get('state') ?? '')
      if (o.iss) back.searchParams.set('iss', issuer)
      return void res.writeHead(302, { location: back.toString() }).end()
    }
    if (u.pathname === '/token') {
      const p = new URLSearchParams(await bodyOf(req))
      st.tokens.push(p)
      let scope = ''
      if (p.get('grant_type') === 'authorization_code') {
        const c = codes.get(p.get('code') ?? '')
        codes.delete(p.get('code') ?? '')
        if (!c || createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url') !== c.challenge || c.redirect !== p.get('redirect_uri')) return json(res, { error: 'invalid_grant' }, 400)
        scope = c.scope
      } else if (p.get('grant_type') === 'refresh_token') {
        if (st.refreshFail) return json(res, st.refreshFail === 400 ? { error: 'invalid_grant' } : { error: 'server_error' }, st.refreshFail)
        const r = refresh.get(p.get('refresh_token') ?? '')
        refresh.delete(p.get('refresh_token') ?? '') // rotation: each refresh token works once
        if (!r) return json(res, { error: 'invalid_grant', error_description: 'refresh token already used' }, 400)
        scope = r.scope
      } else return json(res, { error: 'unsupported_grant_type' }, 400)
      const a = `at-${randomUUID()}`, r = `rt-${randomUUID()}`
      access.add(a)
      refresh.set(r, { scope })
      return json(res, { access_token: a, token_type: 'Bearer', expires_in: 3600, refresh_token: r, scope, ...(st.extra ?? {}) })
    }
    if (u.pathname === '/revoke') { st.revoked.push(new URLSearchParams(await bodyOf(req)).get('token') ?? ''); return json(res, {}, typeof o.revoke === 'number' ? o.revoke : 200) }
    res.writeHead(404).end()
  })
  issuer = `http://127.0.0.1:${port}`
  /** The protected-resource metadata document a fake MCP server serves for `resource` (an MCP URL). */
  const resourceMetadata = (resource: string) => ({ resource, authorization_servers: [issuer], scopes_supported: ['mcp:tools'] })
  return { issuer, st, access, refresh, resourceMetadata, close: () => shut(s) }
}

/** The owner's connect through the app routes: start, follow the authorize redirect like the browser, finish, approve. Returns the last status and body (or the start refusal). */
export async function kitConnect(post: (path: string, body?: unknown) => Response | Promise<Response>, pluginId: string, extra: Record<string, unknown> = {}, redirectUri = 'http://127.0.0.1:48990/callback'): Promise<{ status: number; body: Record<string, unknown>; start?: { url: string; ports?: number[] } }> {
  const p = `/api/apps/${pluginId}/connect`
  const s = await post(p, { step: 'start', redirectUri, ...extra })
  if (s.status !== 200) return { status: s.status, body: { text: await s.text() } }
  const start = (await s.json()) as { url: string; ports?: number[] }
  const back = new URL((await fetch(start.url, { redirect: 'manual' })).headers.get('location')!)
  const fin = await post(p, { step: 'finish', code: back.searchParams.get('code'), state: back.searchParams.get('state'), ...(back.searchParams.has('iss') ? { iss: back.searchParams.get('iss') } : {}) })
  if (fin.status !== 200) return { status: fin.status, body: { text: await fin.text() }, start }
  const review = (await fin.json()) as { hash: string; ticket: string }
  const done = await post(p, { step: 'approve', hash: review.hash, ticket: review.ticket })
  return { status: done.status, body: (await done.json()) as Record<string, unknown>, start }
}
