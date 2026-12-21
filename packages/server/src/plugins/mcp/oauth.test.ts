import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { McpServer as SdkServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import type { AppRow } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { checkIss, cimdClientId, cimdDocument, guardedFetch } from './oauth.js'
import { servers } from './servers.js'

// ---- fixture: an OAuth-protected MCP server (SDK Streamable HTTP transport) and its authorization server, on two loopback ports ----
interface Opts { iss?: 'advertise' | 'omit-advertised' | 'wrong' | 'plain'; ttl?: number; prmResource?: string; issuerLies?: boolean; dcr?: boolean; cimd?: boolean }
async function listen(h: http.RequestListener): Promise<{ s: http.Server; port: number }> {
  const s = http.createServer(h)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return { s, port: (s.address() as AddressInfo).port }
}
const body = async (req: http.IncomingMessage) => { const c: Buffer[] = []; for await (const x of req) c.push(x as Buffer); return Buffer.concat(c).toString() }
const json = (res: http.ServerResponse, o: unknown, status = 200, h: Record<string, string> = {}) => res.writeHead(status, { 'content-type': 'application/json', ...h }).end(JSON.stringify(o))

async function fixture(o: Opts = {}) {
  const st = {
    registered: [] as Record<string, unknown>[], authorizes: [] as URL[], tokens: [] as URLSearchParams[], revoked: [] as string[], mcpAuth: [] as (string | undefined)[],
    forbid: false, ttl: o.ttl ?? 3600,
  }
  const codes = new Map<string, { challenge: string; client: string; redirect: string; scope: string }>()
  const access = new Map<string, string>() // token -> scope
  const refresh = new Map<string, { client: string; scope: string }>()
  const clients = new Set<string>()
  let issuer = ''
  const as = await listen(async (req, res) => {
    const u = new URL(req.url!, 'http://x')
    if (u.pathname === '/.well-known/oauth-authorization-server') {
      return json(res, {
        issuer: o.issuerLies ? 'http://127.0.0.1:1' : issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, revocation_endpoint: `${issuer}/revoke`,
        ...(o.dcr === false ? {} : { registration_endpoint: `${issuer}/register` }), response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'],
        ...(o.cimd ? { client_id_metadata_document_supported: true } : {}),
        ...(o.iss === 'advertise' || o.iss === 'omit-advertised' ? { authorization_response_iss_parameter_supported: true } : {}),
      })
    }
    if (u.pathname === '/register') { const b = JSON.parse(await body(req)) as Record<string, unknown>; st.registered.push(b); const id = `c-${randomUUID()}`; clients.add(id); return json(res, { ...b, client_id: id }, 201) }
    if (u.pathname === '/authorize') {
      st.authorizes.push(u)
      const q = u.searchParams
      codes.set(`code-${st.authorizes.length}`, { challenge: q.get('code_challenge')!, client: q.get('client_id')!, redirect: q.get('redirect_uri')!, scope: q.get('scope') ?? '' })
      const back = new URL(q.get('redirect_uri')!)
      back.searchParams.set('code', `code-${st.authorizes.length}`)
      back.searchParams.set('state', q.get('state')!)
      if (o.iss === 'advertise' || o.iss === 'plain') back.searchParams.set('iss', issuer)
      if (o.iss === 'wrong') back.searchParams.set('iss', 'https://evil.example')
      return void res.writeHead(302, { location: back.toString() }).end()
    }
    if (u.pathname === '/token') {
      const p = new URLSearchParams(await body(req))
      st.tokens.push(p)
      const grant = p.get('grant_type')
      let scope = ''
      let client = p.get('client_id') ?? ''
      if (grant === 'authorization_code') {
        const c = codes.get(p.get('code') ?? '')
        codes.delete(p.get('code') ?? '')
        const ok = c && createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url') === c.challenge && c.redirect === p.get('redirect_uri')
        if (!ok) return json(res, { error: 'invalid_grant' }, 400)
        scope = c.scope
      } else if (grant === 'refresh_token') {
        const r = refresh.get(p.get('refresh_token') ?? '')
        refresh.delete(p.get('refresh_token') ?? '') // rotation: each refresh token works once
        if (!r) return json(res, { error: 'invalid_grant', error_description: 'refresh token already used' }, 400)
        scope = r.scope; client = r.client
      } else return json(res, { error: 'unsupported_grant_type' }, 400)
      if (!p.get('resource')) return json(res, { error: 'invalid_target' }, 400)
      const a = `at-${randomUUID()}`, r = `rt-${randomUUID()}`
      access.set(a, scope)
      refresh.set(r, { client, scope })
      return json(res, { access_token: a, token_type: 'Bearer', expires_in: st.ttl, refresh_token: r, scope })
    }
    if (u.pathname === '/revoke') { st.revoked.push(new URLSearchParams(await body(req)).get('token')!); return json(res, {}) }
    res.writeHead(404).end()
  })
  issuer = `http://127.0.0.1:${as.port}`
  const mcpHost: { url: string } = { url: '' }
  const mcp = await listen(async (req, res) => {
    const u = new URL(req.url!, 'http://x')
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return json(res, { resource: o.prmResource ?? mcpHost.url, authorization_servers: [issuer], scopes_supported: ['mcp:tools'] })
    const raw = await body(req)
    const tok = req.headers.authorization?.replace(/^Bearer /, '')
    st.mcpAuth.push(tok)
    if (!tok || !access.has(tok)) return void res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${mcpHost.url.replace('/mcp', '')}/.well-known/oauth-protected-resource/mcp", scope="mcp:tools"` }).end()
    if (st.forbid) return void res.writeHead(403, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="mcp:tools admin"' }).end()
    const server = new SdkServer({ name: 'oauth-fixture', version: '1' })
    server.registerTool('whoami', { description: 'says hello', inputSchema: { q: z.string().optional() } }, async () => ({ content: [{ type: 'text' as const, text: 'hello from behind OAuth' }] }))
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { void transport.close(); void server.close() })
    await server.connect(transport)
    await transport.handleRequest(req, res, raw ? JSON.parse(raw) : undefined)
  })
  mcpHost.url = `http://127.0.0.1:${mcp.port}/mcp`
  const close = async () => { for (const s of [as.s, mcp.s]) { s.closeAllConnections(); await new Promise((r) => s.close(r)) } }
  return { url: mcpHost.url, issuer, st, access, refresh, close }
}

const H = { authorization: 'Bearer tok' }
const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const c of cleanups.splice(0)) await c() })

function mk() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const app = createApp(m.ctx, 'tok')
  const main = m.ctx.agents.ensureMain()
  const post = (p: string, b?: unknown) => app.request(p, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) })
  const rows = async () => (await (await app.request('/api/apps', { headers: H })).json()) as AppRow[]
  const tc = (): ToolCtx => ({ ctx: m.ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }, signal: new AbortController().signal, toolUseId: 't', toolEntryId: '', widget: () => '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' } })
  const run = (plugin: string, tool: string) => m.ctx.plugins.get(plugin)!.tools.find((t) => t.name === tool)!.run({}, tc())
  return { ...m, app, post, rows, run }
}
const REDIRECT = 'http://127.0.0.1:5555/callback'
/** The owner's browser: open the page, follow the one redirect, report what the loopback listener would have received. */
async function browse(authUrl: string) {
  const r = await fetch(authUrl, { redirect: 'manual' })
  const u = new URL(r.headers.get('location')!)
  return { code: u.searchParams.get('code')!, state: u.searchParams.get('state')!, ...(u.searchParams.has('iss') ? { iss: u.searchParams.get('iss')! } : {}) }
}
type S = ReturnType<typeof mk>
async function signIn(s: S, f: Awaited<ReturnType<typeof fixture>>, extra: Record<string, unknown> = {}, cb: Record<string, unknown> = {}) {
  const base = { name: 'Fixture', url: f.url }
  const first = (await (await s.post('/api/apps/mcp/connect', base)).json()) as { step: string }
  assert.equal(first.step, 'signin')
  const start = (await (await s.post('/api/apps/mcp/connect', { ...base, ...extra, step: 'start', redirectUri: REDIRECT })).json()) as { url: string }
  const got = { ...(await browse(start.url)), ...cb }
  return { start, res: await s.post('/api/apps/mcp/connect', { ...base, step: 'finish', ...got }), got }
}
async function addSigned(s: S, f: Awaited<ReturnType<typeof fixture>>, extra: Record<string, unknown> = {}) {
  const { res } = await signIn(s, f, extra)
  assert.equal(res.status, 200)
  const review = (await res.json()) as { hash: string; ticket: string; tools: { name: string }[] }
  assert.deepEqual(review.tools.map((t) => t.name), ['whoami'])
  const done = await s.post('/api/apps/mcp/connect', { name: 'Fixture', url: f.url, step: 'approve', hash: review.hash, ticket: review.ticket })
  assert.equal(done.status, 200)
  return ((await done.json()) as { id: string }).id
}

test('guardedFetch refuses private, metadata and plain-http hosts, and a redirect into one', async () => {
  const f = guardedFetch()
  await assert.rejects(f('https://169.254.169.254/latest'), /Blocked/)
  await assert.rejects(f('https://10.0.0.1/x'), /Blocked/)
  await assert.rejects(f('https://localhost/x'), /Blocked/)
  await assert.rejects(f('http://example.com/x'), /not https/)
  const hop = await listen((_q, res) => void res.writeHead(302, { location: 'https://169.254.169.254/' }).end())
  cleanups.push(() => hop.s.close())
  await assert.rejects(guardedFetch(['127.0.0.1'])(`http://127.0.0.1:${hop.port}/`), /Blocked/) // the local allowance does not cover the next hop
  const post = await guardedFetch(['127.0.0.1'])(`http://127.0.0.1:${hop.port}/`, { method: 'POST', body: 'x' })
  assert.equal(post.status, 302) // a redirected POST is returned, not followed
})

test('iss table: absent+advertised and any mismatch are refused; absent unadvertised and exact match pass', () => {
  const m = { issuer: 'https://as.example' }
  assert.throws(() => checkIss({ ...m, authorization_response_iss_parameter_supported: true }, undefined), /did not say/)
  assert.doesNotThrow(() => checkIss(m, undefined))
  assert.doesNotThrow(() => checkIss(m, 'https://as.example'))
  for (const bad of ['https://as.example/', 'HTTPS://as.example', '', 'https://evil.example']) assert.throws(() => checkIss(m, bad), /different server/, bad)
})

test('live: a 401 server is signed in with discovery, DCR (native), PKCE, resource and iss; the token is sealed and never reaches a Bot', async () => {
  const f = await fixture({ iss: 'advertise' })
  cleanups.push(f.close)
  const s = mk()
  const id = await addSigned(s, f)
  const rec = servers(s.ctx).get(id)!
  assert.equal(rec.oauth!.issuer, f.issuer)
  assert.equal(rec.oauth!.resource, f.url)
  const a = f.st.authorizes[0]!.searchParams
  assert.equal(a.get('code_challenge_method'), 'S256')
  assert.equal(a.get('resource'), f.url)
  assert.equal(a.get('redirect_uri'), REDIRECT)
  assert.equal(f.st.registered[0]!.application_type, 'native')
  assert.equal(f.st.tokens[0]!.get('resource'), f.url) // the resource is on the token request too
  const at = [...f.access.keys()][0]!
  assert.ok(!JSON.stringify(rec).includes(at), 'the stored record holds no plaintext token')
  assert.ok(!JSON.stringify(rec).includes([...f.refresh.keys()][0]!))
  const out = (await s.run(`mcp:${id}`, `mcp_${id}_whoami`)) as string
  assert.match(out, /hello from behind OAuth/)
  assert.ok(!out.includes(at), 'the tool result carries no token')
  assert.ok(f.st.mcpAuth.includes(at))
  assert.ok(!(await s.rows()).some((r) => JSON.stringify(r).includes(at)))
  assert.ok(!JSON.stringify(s.ctx.audit.list?.() ?? []).includes(at))
})

test('an iss that differs, or is missing when the server advertised one, is refused before the code is redeemed', async () => {
  for (const [iss, re] of [['wrong', /different server/], ['omit-advertised', /did not say/]] as const) {
    const f = await fixture({ iss })
    cleanups.push(f.close)
    const s = mk()
    const { res } = await signIn(s, f)
    assert.equal(res.status, 400)
    assert.match(((await res.json()) as { error: string }).error, re)
    assert.equal(f.st.tokens.length, 0, 'no token request was made')
  }
})

test('an error response with a wrong iss is not trusted either, and the state is single use', async () => {
  const f = await fixture({ iss: 'advertise' })
  cleanups.push(f.close)
  const s = mk()
  const { got } = await signIn(s, f)
  const again = await s.post('/api/apps/mcp/connect', { name: 'Fixture', url: f.url, step: 'finish', ...got })
  assert.equal(again.status, 400) // already used
  const base = { name: 'Fixture', url: f.url }
  const start = (await (await s.post('/api/apps/mcp/connect', { ...base, step: 'start', redirectUri: REDIRECT })).json()) as { url: string }
  const state = new URL(start.url).searchParams.get('state')!
  const bad = await s.post('/api/apps/mcp/connect', { ...base, step: 'finish', state, error: 'access_denied', iss: 'https://evil.example' })
  assert.match(((await bad.json()) as { error: string }).error, /different server/)
})

test('metadata that does not match is refused: wrong resource, wrong issuer, and a redirect URI that is not loopback', async () => {
  const a = await fixture({ prmResource: 'http://127.0.0.1:1/other' })
  const b = await fixture({ issuerLies: true })
  cleanups.push(a.close, b.close)
  const s = mk()
  for (const [f, re] of [[a, /different resource/], [b, /not http:\/\/127\.0\.0\.1:1|says it is/]] as const) {
    const r = await s.post('/api/apps/mcp/connect', { name: 'x', url: f.url, step: 'start', redirectUri: REDIRECT })
    assert.equal(r.status, 400)
    assert.match(((await r.json()) as { error: string }).error, re)
  }
  const c = await fixture()
  cleanups.push(c.close)
  assert.equal((await s.post('/api/apps/mcp/connect', { name: 'x', url: c.url, step: 'start', redirectUri: 'https://evil.example/callback' })).status, 400)
  assert.equal(c.st.registered.length, 0)
})

test('a pre-registered client id is used and nothing is registered', async () => {
  const f = await fixture({ dcr: false })
  cleanups.push(f.close)
  const s = mk()
  await addSigned(s, f, { clientId: 'preregistered-1' })
  assert.equal(f.st.registered.length, 0)
  assert.equal(f.st.authorizes[0]!.searchParams.get('client_id'), 'preregistered-1')
  const none = await fixture({ dcr: false })
  cleanups.push(none.close)
  const r = await s.post('/api/apps/mcp/connect', { name: 'x', url: none.url, step: 'start', redirectUri: REDIRECT })
  assert.match(((await r.json()) as { error: string }).error, /client ID/)
})

test('refresh rotates the refresh token, sends the resource, and replaces the sealed pair', async () => {
  const f = await fixture({ ttl: 1 }) // expires inside the 60 s margin: every call refreshes
  cleanups.push(f.close)
  const s = mk()
  const id = await addSigned(s, f)
  const sealed0 = servers(s.ctx).get(id)!.oauth!.sealed
  assert.match((await s.run(`mcp:${id}`, `mcp_${id}_whoami`)) as string, /hello/)
  assert.match((await s.run(`mcp:${id}`, `mcp_${id}_whoami`)) as string, /hello/)
  const refreshes = f.st.tokens.filter((t) => t.get('grant_type') === 'refresh_token')
  assert.ok(refreshes.length >= 2)
  assert.ok(refreshes.every((t) => t.get('resource') === f.url))
  assert.equal(new Set(refreshes.map((t) => t.get('refresh_token'))).size, refreshes.length, 'each refresh used the newest token')
  assert.notEqual(servers(s.ctx).get(id)!.oauth!.sealed, sealed0)
  assert.equal(servers(s.ctx).get(id)!.oauth!.needs, undefined)
})

test('a refused refresh token parks the server for the owner, who signs in again from its card', async () => {
  const f = await fixture({ ttl: 1 })
  cleanups.push(f.close)
  const s = mk()
  const id = await addSigned(s, f)
  f.refresh.clear() // the server forgot the grant
  await assert.rejects(s.run(`mcp:${id}`, `mcp_${id}_whoami`), /sign in again|Could not refresh/i)
  assert.equal(servers(s.ctx).get(id)!.oauth!.needs, 'signin')
  const row = (await s.rows()).find((r) => r.id === `mcp:${id}`)!
  assert.equal(row.state, 'needs_connection')
  assert.deepEqual(row.connect, { kind: 'oauth' })
  await assert.rejects(s.run(`mcp:${id}`, `mcp_${id}_whoami`), /sign in again/i)
  const start = (await (await s.post(`/api/apps/mcp:${id}/connect`, { step: 'start', redirectUri: REDIRECT })).json()) as { url: string }
  const r = await s.post(`/api/apps/mcp:${id}/connect`, { step: 'finish', ...(await browse(start.url)) })
  assert.equal(r.status, 200)
  assert.equal(servers(s.ctx).get(id)!.oauth!.needs, undefined)
  f.st.ttl = 3600
  assert.match((await s.run(`mcp:${id}`, `mcp_${id}_whoami`)) as string, /hello/)
})

test('a 403 insufficient_scope parks a step-up that asks for the union of scopes, and the retries are capped', async () => {
  const f = await fixture()
  cleanups.push(f.close)
  const s = mk()
  const id = await addSigned(s, f)
  f.st.forbid = true
  await assert.rejects(s.run(`mcp:${id}`, `mcp_${id}_whoami`))
  const o = servers(s.ctx).get(id)!.oauth!
  assert.equal(o.needs, 'scope')
  f.st.forbid = false
  for (let i = 0; i < 3; i++) {
    const start = (await (await s.post(`/api/apps/mcp:${id}/connect`, { step: 'start', redirectUri: REDIRECT })).json()) as { url: string }
    assert.deepEqual(new URL(start.url).searchParams.get('scope')!.split(' ').sort(), ['admin', 'mcp:tools'])
    await s.post(`/api/apps/mcp:${id}/connect`, { step: 'finish', ...(await browse(start.url)) })
    f.st.forbid = true
    await s.run(`mcp:${id}`, `mcp_${id}_whoami`).catch(() => {})
    f.st.forbid = false
  }
  const r = await s.post(`/api/apps/mcp:${id}/connect`, { step: 'start', redirectUri: REDIRECT })
  assert.equal(r.status, 400)
  assert.match(((await r.json()) as { error: string }).error, /keeps asking/)
})

test('sign out revokes and drops the tokens; removing the server revokes and deletes the record', async () => {
  const f = await fixture()
  cleanups.push(f.close)
  const s = mk()
  const id = await addSigned(s, f)
  const rt = [...f.refresh.keys()][0]!
  assert.equal((await s.post(`/api/apps/mcp/servers/${id}/signout`)).status, 200)
  assert.equal(f.st.revoked[0], rt) // INT-4: the refresh token first, then the access token too
  assert.equal(f.st.revoked.length, 2)
  assert.equal(servers(s.ctx).get(id)!.oauth!.needs, 'signin')
  await assert.rejects(s.run(`mcp:${id}`, `mcp_${id}_whoami`), /sign in again/i)
  const start = (await (await s.post(`/api/apps/mcp:${id}/connect`, { step: 'start', redirectUri: REDIRECT })).json()) as { url: string }
  await s.post(`/api/apps/mcp:${id}/connect`, { step: 'finish', ...(await browse(start.url)) })
  const rt2 = [...f.refresh.keys()].pop()!
  assert.equal((await s.post(`/api/apps/mcp:${id}/disconnect`)).status, 200)
  assert.ok(f.st.revoked.includes(rt2))
  assert.equal(servers(s.ctx).get(id), undefined)
})

test('a server that does not ask for a sign-in is not offered one', async () => {
  const open = await listen(async (req, res) => { await body(req); res.writeHead(500).end() })
  cleanups.push(() => open.s.close())
  const s = mk()
  const r = await s.post('/api/apps/mcp/connect', { name: 'x', url: `http://127.0.0.1:${open.port}/mcp`, step: 'start', redirectUri: REDIRECT })
  assert.equal(r.status, 400)
  assert.match(((await r.json()) as { error: string }).error, /does not ask/)
})

const CIMD = 'https://tabs.example.com/oauth/client.json'
const setCimd = (s: S, v: string) => s.ctx.settings.put({ plugins: { mcp: { clientMetadataUrl: v } } } as never, 'owner')

test('CIMD url validation: only an https URL with a path and nothing else is accepted; empty is off', () => {
  assert.equal(cimdClientId(''), undefined)
  assert.equal(cimdClientId(CIMD), CIMD)
  for (const bad of ['http://tabs.example.com/c.json', 'https://tabs.example.com/', 'https://tabs.example.com', 'https://u:p@tabs.example.com/c.json', 'https://tabs.example.com/c.json#x', 'https://tabs.example.com/c.json?a=1', 'https://tabs.example.com/a/../c.json', 'https://tabs.example.com/a/%2e%2e/c.json', 'not a url']) assert.throws(() => cimdClientId(bad), /client metadata URL/, bad)
  assert.equal(cimdDocument(CIMD).client_id, CIMD)
})

test('live CIMD: used when set and the server advertises support; no registration happens', async () => {
  const f = await fixture({ cimd: true })
  cleanups.push(f.close)
  const s = mk()
  setCimd(s, CIMD)
  await addSigned(s, f)
  assert.equal(f.st.authorizes[0]!.searchParams.get('client_id'), CIMD)
  assert.equal(f.st.registered.length, 0)
  assert.equal(f.st.tokens[0]!.get('client_id'), CIMD)
  assert.equal(f.st.tokens[0]!.get('client_secret'), null)
})

test('CIMD still gated: unset, or a server that does not advertise it, falls back to DCR; a typed client id wins; a bad URL refuses', async () => {
  const cases: [Parameters<typeof fixture>[0], string, Record<string, unknown>][] = [[{ cimd: true }, '', {}], [{}, CIMD, {}]]
  for (const [o, url, extra] of cases) {
    const f = await fixture(o)
    cleanups.push(f.close)
    const s = mk()
    setCimd(s, url)
    await addSigned(s, f, extra)
    assert.equal(f.st.registered.length, 1)
    assert.notEqual(f.st.authorizes[0]!.searchParams.get('client_id'), CIMD)
  }
  const f = await fixture({ cimd: true })
  cleanups.push(f.close)
  const s = mk()
  setCimd(s, CIMD)
  await addSigned(s, f, { clientId: 'typed-id' })
  assert.equal(f.st.authorizes[0]!.searchParams.get('client_id'), 'typed-id')
  const g = await fixture({ cimd: true })
  cleanups.push(g.close)
  const s2 = mk()
  setCimd(s2, 'http://tabs.example.com/c.json')
  const base = { name: 'Fixture', url: g.url }
  const r = await s2.post('/api/apps/mcp/connect', { ...base, step: 'start', redirectUri: REDIRECT })
  assert.equal(r.status, 400)
  assert.equal(g.st.authorizes.length, 0)
})

test('the metadata document route is owner-only and empty until the setting is set', async () => {
  const s = mk()
  const get = () => s.app.request('/api/apps/mcp/client-metadata', { headers: H })
  assert.deepEqual(await (await get()).json(), { url: null })
  setCimd(s, CIMD)
  const j = (await (await get()).json()) as { url: string; document: { client_id: string; redirect_uris: string[] }; unverified: boolean }
  assert.equal(j.document.client_id, CIMD)
  assert.equal(j.unverified, true)
  assert.equal((await s.app.request('/api/apps/mcp/client-metadata')).status, 401)
})
