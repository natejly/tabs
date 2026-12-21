import { randomBytes } from 'node:crypto'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, exchangeAuthorization, extractWWWAuthenticateParams, refreshAuthorization, registerClient, startAuthorization } from '@modelcontextprotocol/sdk/client/auth.js'
import type { AuthorizationServerMetadata, OAuthClientInformationMixed } from '@modelcontextprotocol/sdk/shared/auth.js'
import { checkResourceAllowed, resourceUrlFromServerUrl } from '@modelcontextprotocol/sdk/shared/auth-utils.js'
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { CtxWeakMap } from '../../rawctx.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { errMsg } from '../../util.js'
import { parseSecretRef } from '@boathouse/protocol'
import { derefSecret, readRef } from '../secrets/providers.js'
import { privateDnsBlocked } from '../web/tools.js'
import type { McpServer } from './servers.js'

/** Non-secret half of a server's OAuth state; the tokens and client secret are in `sealed`. */
export interface McpOAuth {
  /** The authorization server's `issuer`, recorded at sign-in: tokens and client credentials are never used with another one. */
  issuer: string
  resource: string
  scope?: string
  /** `signin`: the refresh token is gone or was refused. `scope`: the server asked for more access (step-up). Both wait for the owner's click. */
  needs?: 'signin' | 'scope'
  /** Scope to ask for at the next sign-in (the union of what was granted and what the server challenged). */
  want?: string
  /** Step-ups since the last plain sign-in; capped. */
  stepUps?: number
  signedInAt: number
  /** When a refresh last succeeded (the keep-alive job reads it). Not secret. */
  refreshedAt?: number
  /** Who is signed in, for display only: from the token response, else a read-only tool. Not secret, never sent to a model. */
  account?: { label: string }
  /** AES-GCM sealed JSON of `Secret` (secrets.ts). */
  sealed: string
}
/** How the sign-in client is chosen for a catalog entry (the entry decides; a request never does, except the typed id of `byo`). */
export type Strategy = { kind: 'byo' } | { kind: 'public'; clientId: string } | { kind: 'cimd' } | { kind: 'dcr' }
/** The outcome of RFC 7009 revocation: `revoked` only when the vendor answered 2xx. */
export type RevokeResult = { revoked: true } | { revoked: false; why: 'no-endpoint' | 'no-token' | 'refused' | 'unreachable' }
interface Secret { asUrl: string; client: OAuthClientInformationMixed; tokens?: { access: string; refresh?: string; exp: number } }

export const oauthLimits = { fetchMs: 15_000, pendingMs: 600_000, maxStepUps: 3, hops: 3, maxBody: 1_000_000 }
const LOOPBACK = ['localhost', '127.0.0.1', '::1']
const bare = (h: string) => h.replace(/^\[|\]$/g, '')
const b64 = (n: number) => randomBytes(n).toString('base64url')

/** Hosts that may be private: the MCP server's own when the owner pointed Tabs at a loopback address (a dev server and its auth server). */
export const localHostsFor = (serverUrl: string): string[] => (LOOPBACK.includes(bare(new URL(serverUrl).hostname)) ? LOOPBACK : [])

function rawRequest(u: URL, method: string, headers: Headers, body: string | undefined, pinned: { address: string; family: number }, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method, headers: Object.fromEntries(headers), signal,
      lookup: ((_h: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) => (opts?.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family))) as never, // connect to the address that was checked
    }, (r) => {
      const chunks: Buffer[] = []
      let n = 0
      r.on('data', (c: Buffer) => { n += c.length; if (n > oauthLimits.maxBody) r.destroy(new Error('The response was too large')); else chunks.push(c) })
      r.on('error', reject)
      r.on('end', () => {
        const h = new Headers()
        for (const [k, v] of Object.entries(r.headers)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) h.append(k, x)
        const s = r.statusCode ?? 0
        resolve(new Response(s === 204 || s === 205 || s === 304 || (s >= 100 && s < 200) ? null : Buffer.concat(chunks), { status: s, headers: h }))
      })
    })
    req.on('error', reject)
    req.end(body)
  })
}

/**
 * fetch for the discovery, registration and token requests (the URLs come from a third party). Every hop is resolved and refused when it is private, loopback,
 * link-local or metadata, the checked address is the one connected to (no rebinding between check and connect), plain http only for `local` hosts, and a redirect
 * is followed (GET only, a few hops) only after the next hop passed the same check. A POST that is redirected is returned as it is: the caller sees a failure.
 */
export function guardedFetch(local: string[] = []): FetchLike {
  return async (input, init) => {
    let u = new URL(String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers = new Headers(init?.headers)
    const body = init?.body === undefined || init.body === null ? undefined : String(init.body)
    const signal = AbortSignal.any([AbortSignal.timeout(oauthLimits.fetchMs), ...(init?.signal ? [init.signal] : [])])
    for (let hop = 0; hop <= oauthLimits.hops; hop++) {
      const host = bare(u.hostname)
      const isLocal = local.includes(host)
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) throw new Error(`Refused: ${u.protocol}//${host} is not https`)
      if (u.username || u.password) throw new Error('Refused: a URL with a login in it')
      const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.promises.lookup(host, { all: true })
      if (!addrs.length) throw new Error(`Could not resolve ${host}`)
      if (!isLocal && privateDnsBlocked(host, addrs)) throw new Error(`Blocked: ${host} resolves to a private or local address`)
      const res = await rawRequest(u, method, headers, body, addrs[0]!, signal)
      const loc = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && loc && method === 'GET' && init?.redirect !== 'manual') { u = new URL(loc, u); continue }
      return res
    }
    throw new Error('Too many redirects')
  }
}

const okEndpoint = (raw: string, local: string[]): boolean => { try { const u = new URL(raw); return u.protocol === 'https:' || (u.protocol === 'http:' && local.includes(bare(u.hostname))) } catch { return false } }

export interface Discovered { asUrl: string; meta: AuthorizationServerMetadata; resource: string; scope?: string }

/** An unauthenticated request to the server; undefined unless it answers 401 (it wants a sign-in). Never sends a credential. */
export async function wantsSignIn(serverUrl: string): Promise<{ scope?: string; resourceMetadataUrl?: URL } | undefined> {
  const res = await guardedFetch(localHostsFor(serverUrl))(serverUrl, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'boathouse', version: '1.0.0' } } }),
  }).catch(() => undefined)
  if (res?.status !== 401) return undefined
  return extractWWWAuthenticateParams(res)
}

/** RFC 9728 (resource metadata from the 401, else the well-known path), then RFC 8414 / OIDC for the authorization server. Every mismatch is refused. */
export async function discover(serverUrl: string, hint: { scope?: string; resourceMetadataUrl?: URL } = {}): Promise<Discovered> {
  const local = localHostsFor(serverUrl)
  const f = guardedFetch(local)
  let prm
  try { prm = await discoverOAuthProtectedResourceMetadata(serverUrl, { resourceMetadataUrl: hint.resourceMetadataUrl }, f) } catch { /* a server from before RFC 9728: its own origin is the authorization server */ }
  const resource = prm?.resource ?? resourceUrlFromServerUrl(serverUrl).href
  if (prm?.resource && !checkResourceAllowed({ requestedResource: resourceUrlFromServerUrl(serverUrl), configuredResource: prm.resource })) throw new Error(`This server's metadata is for a different resource (${prm.resource}), so Tabs will not sign in with it`)
  const asUrl = prm?.authorization_servers?.[0] ?? new URL('/', serverUrl).href // ponytail: only the first listed authorization server is tried
  const meta = await discoverAuthorizationServerMetadata(asUrl, { fetchFn: f })
  if (!meta) throw new Error('The sign-in server publishes no OAuth metadata')
  if (prm?.authorization_servers?.[0] ? meta.issuer !== asUrl : new URL(meta.issuer).href !== asUrl) throw new Error(`The sign-in server says it is ${meta.issuer}, not ${asUrl}: refused`)
  for (const e of [meta.authorization_endpoint, meta.token_endpoint, meta.registration_endpoint]) if (e && !okEndpoint(e, local)) throw new Error('The sign-in server uses an endpoint that is not https: refused')
  return { asUrl, meta, resource, scope: hint.scope ?? prm?.scopes_supported?.join(' ') }
}

/** RFC 9207: `iss` must equal the recorded issuer, compared as a plain string. Absent is refused when the server advertised it would send one. Also applies to error responses. */
export function checkIss(meta: { issuer: string; authorization_response_iss_parameter_supported?: unknown }, iss: unknown): void {
  if (iss === undefined || iss === null) {
    if (meta.authorization_response_iss_parameter_supported === true) throw new Error('The sign-in response did not say which server sent it: refused')
    return
  }
  if (iss !== meta.issuer) throw new Error('The sign-in response came from a different server than the one Tabs started with: refused')
}

// ---- sign-in (10 minutes, in memory: a restart just means signing in again) ----
interface Pending { verifier: string; redirectUri: string; d: Discovered; client: OAuthClientInformationMixed; serverUrl: string; scope?: string; rec?: string; stepUp: boolean; exp: number }
const pending = new CtxWeakMap<Map<string, Pending>>()
/** A finished sign-in waiting for the owner to approve the tools (add flow): the tokens live only here until then. */
const signed = new CtxWeakMap<Map<string, { serverUrl: string; oauth: McpOAuth; secret: Secret; access: string; exp: number }>>()
const MAX_PENDING = 20
const room = <V extends { exp: number }>(m: Map<string, V>): void => {
  const now = Date.now()
  for (const [k, v] of m) if (v.exp < now) m.delete(k)
  while (m.size >= MAX_PENDING) m.delete(m.keys().next().value!)
}
const mapOf = <V>(w: CtxWeakMap<Map<string, V>>, ctx: Ctx): Map<string, V> => { let m = w.get(ctx); if (!m) w.set(ctx, (m = new Map())); return m }

function checkRedirect(uri: unknown): string {
  let u: URL
  try { u = new URL(String(uri)) } catch { throw new Error('redirectUri is not a valid URL') }
  if (u.protocol !== 'http:' || !LOOPBACK.includes(bare(u.hostname)) || u.pathname !== '/callback' || u.search || u.hash) throw new Error('redirectUri must be a loopback /callback URL')
  return u.toString()
}

/**
 * Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document-00, the MCP authorization spec's second registration choice): the client_id IS an https URL the
 * authorization server fetches. The URL needs a path and no fragment, credentials, query or dot segments. Empty means off; anything else that is not valid is refused
 * (the owner set it on purpose, so a typo is told, not skipped). UNVERIFIED: Tabs has no public host yet, so no real server has fetched a document from it.
 */
export function cimdClientId(raw: unknown): string | undefined {
  const t = typeof raw === 'string' ? raw.trim() : ''
  if (!t) return undefined
  let u: URL
  try { u = new URL(t) } catch { throw new Error('The client metadata URL is not a valid URL') }
  if (t.length > 2048 || u.protocol !== 'https:' || u.username || u.password || u.hash || u.search || /[#?]/.test(t) || u.pathname === '/' || /\/\.\.?(\/|$)/.test(t) || /%2e|%2f|%5c/i.test(t)) throw new Error('The client metadata URL must be an https URL with a path, and no query, fragment, login or . and .. segments')
  return u.href
}

/** The JSON the metadata URL must serve (Content-Type application/json, no login). Loopback redirects without a port: RFC 8252 lets the server accept any port, as Tabs listens on a random one. */
export function cimdDocument(clientId: string): Record<string, unknown> {
  return {
    client_id: clientId, client_name: 'Tabs', application_type: 'native',
    redirect_uris: ['http://127.0.0.1/callback', 'http://[::1]/callback'],
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
  }
}

export interface StartOpts { serverUrl: string; redirectUri: unknown; clientId?: string; clientSecret?: string; scope?: string; rec?: McpServer; /** A catalog entry's client choice; absent = the generic order (typed id, owner CIMD setting, DCR). */ strategy?: Strategy }

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const named = (v: unknown, ...keys: string[]): string | undefined => {
  if (typeof v === 'string') return text(v)
  if (v && typeof v === 'object') for (const k of keys) { const x = text((v as Record<string, unknown>)[k]); if (x) return x }
  return undefined
}
/** Display text from a third party: control and bidi characters out, one line, at most 80 characters. Markup is left alone (the renderer shows it as text). */
export const cleanLabel = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\u{2028}\u{2029}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim()
/** The claims of an id_token, decoded WITHOUT checking the signature: shown as a label only, never a trust decision. */
function idClaims(t: unknown): Record<string, unknown> {
  try {
    const part = typeof t === 'string' ? t.split('.')[1] : undefined
    return part ? (JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>) : {}
  } catch { return {} }
}
/** The fixed allow-list of token-response fields that name the account (UNVERIFIED against real vendors, QA Q2): workspace first, then person. */
export function accountLabel(resp: unknown): string | undefined {
  const r = (resp && typeof resp === 'object' ? resp : {}) as Record<string, unknown>
  const au = (r.authed_user && typeof r.authed_user === 'object' ? r.authed_user : {}) as Record<string, unknown>
  const claims = idClaims(r.id_token)
  const cands = [named(r.workspace_name), named(r.workspace, 'name'), named(r.team, 'name'), named(r.organization, 'name'), named(r.user, 'name', 'email'), text(au.name), text(au.email), text(claims.name), text(claims.email), text(claims.preferred_username)]
  for (const c of cands) { const l = c && cleanLabel(c); if (l) return l }
  return undefined
}

/** The client as the token endpoint needs it: a client secret that is a secret-provider reference is read now. The stored client keeps the reference, never the value. */
async function withSecret(ctx: Ctx, c: OAuthClientInformationMixed): Promise<OAuthClientInformationMixed> {
  if (!c.client_secret || !parseSecretRef(c.client_secret)) return c
  const v = await derefSecret(ctx, c.client_secret)
  rememberSecret(v)
  return { ...c, client_secret: v }
}

/** Discovery, registration (pre-registered client, else dynamic registration as a native app), PKCE and `resource`. Returns the page the owner's browser opens. */
export async function startSignIn(ctx: Ctx, o: StartOpts): Promise<string> {
  const redirectUri = checkRedirect(o.redirectUri)
  const hint = await wantsSignIn(o.serverUrl)
  if (!hint && !o.rec) throw new Error('This server does not ask for a sign-in')
  const d = await discover(o.serverUrl, hint ?? {})
  const scope = o.scope ?? d.scope
  let client: OAuthClientInformationMixed
  const cimd = cimdClientId(ctx.settings.pluginSetting('mcp', 'clientMetadataUrl')) // owner-only setting, empty by default
  const st = o.strategy
  const cimdOk = !!cimd && (d.meta as { client_id_metadata_document_supported?: unknown }).client_id_metadata_document_supported === true
  // A catalog entry chooses its own client: `byo` (typed id; a re-sign-in reuses the stored client), `public` (shipped id, PKCE, no secret), `cimd` (only when set and
  // advertised, else DCR), `dcr`. Without a strategy the order is: a client id the owner typed, then the metadata document, then dynamic registration.
  if (st?.kind === 'byo') {
    if (o.clientId) client = { client_id: o.clientId, ...(o.clientSecret ? { client_secret: o.clientSecret } : {}) }
    else if (o.rec?.oauth) client = secretOf(ctx, o.rec.oauth).client
    else throw new Error('This service needs the client ID and secret of your own app: create it first')
  } else if (st?.kind === 'public') client = { client_id: st.clientId }
  else if (!st && o.clientId) client = { client_id: o.clientId, ...(o.clientSecret ? { client_secret: o.clientSecret } : {}) }
  else if (st?.kind !== 'dcr' && cimdOk) client = { client_id: cimd! }
  else if (d.meta.registration_endpoint) {
    client = await registerClient(d.asUrl, {
      metadata: d.meta, scope, fetchFn: guardedFetch(localHostsFor(o.serverUrl)),
      clientMetadata: { client_name: 'Tabs', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native' } as never,
    })
  } else throw new Error('This sign-in server needs a client ID registered for Tabs. Enter one under OAuth client ID')
  const ref = client.client_secret ? parseSecretRef(client.client_secret) : undefined
  if (ref) await readRef(ctx, ref.provider, ref.ref) // checked now, so a wrong reference is caught before the browser opens
  else if (client.client_secret) rememberSecret(client.client_secret)
  const state = b64(16)
  const { authorizationUrl, codeVerifier } = await startAuthorization(d.asUrl, { metadata: d.meta, clientInformation: client, redirectUrl: redirectUri, scope, state, resource: d.resource })
  const m = mapOf(pending, ctx)
  room(m)
  m.set(state, { verifier: codeVerifier, redirectUri, d, client, serverUrl: o.serverUrl, scope, rec: o.rec?.id, stepUp: o.rec?.oauth?.needs === 'scope', exp: Date.now() + oauthLimits.pendingMs })
  return authorizationUrl.toString()
}

export interface Callback { code?: unknown; state?: unknown; iss?: unknown; error?: unknown }
/** Single use. Checks the state, then `iss`, and only then redeems the code. */
export async function finishSignIn(ctx: Ctx, cb: Callback): Promise<{ ticket?: string; serverUrl: string; oauth: McpOAuth; secret: Secret; rec?: string }> {
  const m = mapOf(pending, ctx)
  const p = typeof cb.state === 'string' ? m.get(cb.state) : undefined
  if (typeof cb.state === 'string') m.delete(cb.state)
  if (!p || p.exp < Date.now()) throw new Error('Sign-in expired or unknown: start again')
  checkIss(p.d.meta, cb.iss)
  if (cb.error) throw new Error(`The server refused the sign-in: ${String(cb.error).replace(/[^\w .-]/g, '').slice(0, 60)}`)
  if (typeof cb.code !== 'string' || !cb.code) throw new Error('Sign-in returned no code')
  // The SDK strips every token-response field it does not know (`team`, `authed_user`...), so the account label is read from a clone of that one response.
  const base = guardedFetch(localHostsFor(p.serverUrl))
  let seen: unknown
  const tee: FetchLike = async (input, init) => {
    const res = await base(input, init)
    try { if (res.ok && new URL(String(input)).href === new URL(p.d.meta.token_endpoint).href) seen = await res.clone().json() } catch { /* no label then */ }
    return res
  }
  const t = await exchangeAuthorization(p.d.asUrl, { metadata: p.d.meta, clientInformation: await withSecret(ctx, p.client), authorizationCode: cb.code, codeVerifier: p.verifier, redirectUri: p.redirectUri, resource: p.d.resource, fetchFn: tee })
  if (String(t.token_type).toLowerCase() !== 'bearer') throw new Error('The server issued a token Tabs cannot use')
  rememberSecret(t.access_token)
  if (t.refresh_token) rememberSecret(t.refresh_token)
  const secret: Secret = { asUrl: p.d.asUrl, client: p.client, tokens: { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in ?? 3600) * 1000 } }
  const prev = p.rec ? recs(ctx, p.rec).get(p.rec)?.oauth : undefined
  const granted = t.scope ?? p.scope
  const label = accountLabel(seen) // a re-sign-in may be another account: never carry the old label over; integrationAccount re-reads it
  const oauth: McpOAuth = { issuer: p.d.meta.issuer, resource: p.d.resource, ...(granted ? { scope: granted } : {}), ...(label ? { account: { label } } : {}), ...(p.stepUp ? { stepUps: (prev?.stepUps ?? 0) + 1 } : {}), signedInAt: Date.now(), sealed: seal(ctx.cfg.dataRoot, JSON.stringify(secret)) }
  return { serverUrl: p.serverUrl, oauth, secret, rec: p.rec }
}

/** Add flow: park a finished sign-in under a ticket until the owner approves the tools. */
export function parkSignIn(ctx: Ctx, r: { serverUrl: string; oauth: McpOAuth; secret: Secret }): string {
  const m = mapOf(signed, ctx)
  room(m)
  const ticket = b64(16)
  m.set(ticket, { serverUrl: r.serverUrl, oauth: r.oauth, secret: r.secret, access: r.secret.tokens!.access, exp: Date.now() + oauthLimits.pendingMs })
  return ticket
}
export function parked(ctx: Ctx, ticket: unknown, serverUrl: string, take = false): { oauth: McpOAuth; access: string } {
  const m = mapOf(signed, ctx)
  const s = typeof ticket === 'string' ? m.get(ticket) : undefined
  if (!s || s.exp < Date.now() || s.serverUrl !== serverUrl) throw new Error('Sign-in expired: sign in again')
  if (take) m.delete(ticket as string)
  return { oauth: s.oauth, access: s.access }
}

// ---- using and refreshing tokens ----
const secretOf = (ctx: Ctx, o: McpOAuth): Secret => JSON.parse(open(ctx.cfg.dataRoot, o.sealed)) as Secret
const flights = new CtxWeakMap<Map<string, Promise<string>>>()
/** Sign-in records live in `mcp_servers`; a coding-session server (plugins/code-mcp, ids `cm-…`) keeps its own in `code_mcp_servers`. Both carry id, name, url and oauth. */
export const CODE_MCP_PREFIX = 'cm-'
const recs = (ctx: Ctx, id = '') => ctx.store<McpServer>(id.startsWith(CODE_MCP_PREFIX) ? 'code_mcp_servers' : 'mcp_servers')
function mark(ctx: Ctx, id: string, patch: Partial<McpOAuth>): void {
  const cur = recs(ctx, id).get(id)
  if (cur?.oauth) recs(ctx, id).put({ ...cur, oauth: { ...cur.oauth, ...patch } })
}
/** Generic seam: a call each time a sign-in moves into "sign in again" (once per transition, so a retry does not repeat it). */
const lapseFns: ((ctx: Ctx, rec: McpServer) => void)[] = []
export const onLapse = (fn: (ctx: Ctx, rec: McpServer) => void): void => { lapseFns.push(fn) }
function lapse(ctx: Ctx, id: string): void {
  const cur = recs(ctx, id).get(id)
  if (!cur?.oauth || cur.oauth.needs === 'signin') return
  mark(ctx, id, { needs: 'signin' })
  const next = recs(ctx, id).get(id)
  for (const f of lapseFns) { try { if (next) f(ctx, next) } catch (e) { log.warn('mcp', `[mcp] lapse listener failed: ${errMsg(e).slice(0, 100)}`) } }
}

/** The access token for a server, refreshed when it is about to expire. One refresh at a time per server (the refresh token rotates); the new pair replaces the old in one write. */
export function bearer(ctx: Ctx, id: string, force = false): Promise<string> {
  const rec = recs(ctx, id).get(id)
  if (!rec?.oauth) return Promise.reject(new Error('This server has no sign-in'))
  if (rec.oauth.needs === 'signin') return Promise.reject(new Error(`${rec.name} needs you to sign in again`))
  const s = secretOf(ctx, rec.oauth)
  const t = s.tokens
  if (!t) return Promise.reject(new Error(`${rec.name} needs you to sign in again`))
  if (!force && t.exp - 60_000 > Date.now()) { rememberSecret(t.access); return Promise.resolve(t.access) }
  const fl = mapOf(flights, ctx) as Map<string, Promise<string>>
  let p = fl.get(id)
  if (!p) {
    p = refresh(ctx, id, rec, s).finally(() => fl.delete(id))
    fl.set(id, p)
  }
  return p
}

/** Whether an idle sign-in should be refreshed now: its access token is past half its life, or the last refresh was more than 6 days ago. Reads the sealed token's expiry only; nothing leaves. */
export function refreshDue(ctx: Ctx, rec: McpServer, now = Date.now()): boolean {
  if (!rec.oauth || rec.oauth.needs) return false
  const t = secretOf(ctx, rec.oauth).tokens
  if (!t?.refresh) return false
  const issued = rec.oauth.refreshedAt ?? rec.oauth.signedInAt
  return now - issued > 6 * 86_400_000 || now - issued > (t.exp - issued) / 2
}

/** The stored access token when it is good for `lead` more ms; no refresh, no await (a session start is synchronous). */
export function liveToken(ctx: Ctx, id: string, lead = 60_000): string | undefined {
  const rec = recs(ctx, id).get(id)
  const t = rec?.oauth && !rec.oauth.needs ? secretOf(ctx, rec.oauth).tokens : undefined
  if (!t || t.exp - lead <= Date.now()) return undefined
  rememberSecret(t.access)
  return t.access
}

async function refresh(ctx: Ctx, id: string, rec: McpServer, s: Secret): Promise<string> {
  const o = rec.oauth!
  if (!s.tokens?.refresh) { lapse(ctx, id); throw new Error(`${rec.name} needs you to sign in again`) }
  const f = guardedFetch(localHostsFor(rec.url))
  try {
    const meta = await discoverAuthorizationServerMetadata(s.asUrl, { fetchFn: f })
    if (!meta || meta.issuer !== o.issuer) throw Object.assign(new Error('The sign-in server is not the one this sign-in came from: refused'), { fatal: true })
    const t = await refreshAuthorization(s.asUrl, { metadata: meta, clientInformation: await withSecret(ctx, s.client), refreshToken: s.tokens.refresh, resource: o.resource, fetchFn: f })
    rememberSecret(t.access_token)
    if (t.refresh_token) rememberSecret(t.refresh_token)
    const next: Secret = { ...s, tokens: { access: t.access_token, refresh: t.refresh_token ?? s.tokens.refresh, exp: Date.now() + (t.expires_in ?? 3600) * 1000 } } // a rotated refresh token replaces the old one
    const cur = recs(ctx, id).get(id)
    if (cur?.oauth) recs(ctx, id).put({ ...cur, oauth: { ...cur.oauth, refreshedAt: Date.now(), sealed: seal(ctx.cfg.dataRoot, JSON.stringify(next)) } })
    return t.access_token
  } catch (e) {
    // a refused or rotated-away refresh token cannot work again; a network error can
    if ((e as { fatal?: boolean }).fatal || /invalid_grant|invalid_client|unauthorized_client|refresh token|invalid_token/i.test(`${(e as { name?: string }).name} ${errMsg(e)}`) || (e as { constructor?: { name?: string } }).constructor?.name === 'InvalidGrantError') lapse(ctx, id)
    log.warn('mcp', `[mcp] could not refresh the sign-in for ${id}: ${errMsg(e).slice(0, 100)}`)
    throw new Error(`Could not refresh the sign-in for ${rec.name}: ${errMsg(e)}`)
  }
}

const union = (a?: string, b?: string): string => [...new Set(`${a ?? ''} ${b ?? ''}`.split(/\s+/).filter(Boolean))].join(' ')

/** fetch for a server's MCP requests: the current access token on every request, one refresh-and-retry on a 401, and a 403 `insufficient_scope` parks a step-up for the owner. */
export function authFetch(ctx: Ctx, id: string): FetchLike {
  return async (input, init) => {
    const send = async (force: boolean) => {
      const h = new Headers(init?.headers)
      h.set('Authorization', `Bearer ${await bearer(ctx, id, force)}`)
      return fetch(input, { ...init, headers: h })
    }
    let res = await send(false)
    if (res.status === 401) { void res.body?.cancel(); res = await send(true) }
    if (res.status === 403) {
      const w = extractWWWAuthenticateParams(res)
      const o = recs(ctx, id).get(id)?.oauth
      if (w.error === 'insufficient_scope' && o) mark(ctx, id, { needs: 'scope', want: union(o.want ?? o.scope, w.scope) })
    }
    return res
  }
}

/** True once the sign-in needs the owner (the server is not contacted until then). */
export const needsOwner = (rec: McpServer): string | undefined =>
  rec.oauth?.needs === 'scope' ? 'needs more access: sign in again to allow it' : rec.oauth?.needs === 'signin' ? 'sign in again' : undefined

/** Refuse a step-up once the server has asked too many times. */
export function checkStepUp(rec: McpServer): void {
  if (rec.oauth?.needs === 'scope' && (rec.oauth.stepUps ?? 0) >= oauthLimits.maxStepUps) throw new Error('This server keeps asking for more access. Tabs stopped; remove it and add it again if you want that')
}

/** Revoke (RFC 7009, best effort) and drop the tokens: the server entry stays and waits for a new sign-in. */
export async function signOut(ctx: Ctx, rec: McpServer): Promise<RevokeResult | undefined> {
  if (!rec.oauth) return undefined
  const s = secretOf(ctx, rec.oauth)
  const r = await revoke(ctx, s, rec)
  recs(ctx, rec.id).put({ ...rec, oauth: { ...rec.oauth, needs: 'signin', sealed: seal(ctx.cfg.dataRoot, JSON.stringify({ ...s, tokens: undefined })) } })
  return r
}

/**
 * RFC 7009 at the issuer's revocation endpoint: the refresh token first, then the access token too when both exist. `revoked` only when the vendor answered 2xx
 * for the token that matters (the refresh token when there is one). Never throws (removal must not hang on a dead server), never reads a response body, and no token
 * is in the result or in any log line.
 */
export async function revoke(ctx: Ctx, s: Secret, rec: McpServer): Promise<RevokeResult> {
  if (!s.tokens) return { revoked: false, why: 'no-token' }
  try {
    const f = guardedFetch(localHostsFor(rec.url))
    const meta = await discoverAuthorizationServerMetadata(s.asUrl, { fetchFn: f })
    const ep = (meta as { revocation_endpoint?: string } | undefined)?.revocation_endpoint
    if (!meta || meta.issuer !== rec.oauth?.issuer || !ep) return { revoked: false, why: 'no-endpoint' }
    const client = await withSecret(ctx, s.client)
    const one = async (token: string, hint: string): Promise<'ok' | 'refused' | 'unreachable'> => {
      try {
        const body = new URLSearchParams({ token, token_type_hint: hint, client_id: client.client_id, ...(client.client_secret ? { client_secret: client.client_secret } : {}) })
        const r = await f(ep, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() })
        void r.body?.cancel().catch(() => {})
        return r.status >= 200 && r.status < 300 ? 'ok' : 'refused'
      } catch { return 'unreachable' }
    }
    const first = s.tokens.refresh ? await one(s.tokens.refresh, 'refresh_token') : undefined
    const second = !s.tokens.refresh || s.tokens.access ? await one(s.tokens.access, 'access_token') : undefined
    const main = first ?? second!
    return main === 'ok' ? { revoked: true } : { revoked: false, why: main }
  } catch { return { revoked: false, why: 'unreachable' } }
}
export const revokeAll = (ctx: Ctx, rec: McpServer): Promise<RevokeResult | undefined> => (rec.oauth ? revoke(ctx, secretOf(ctx, rec.oauth), rec) : Promise.resolve(undefined))
