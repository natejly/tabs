import { parseSecretRef, SETTINGS_PATHS } from '@boathouse/protocol'
import { derefSecret, onProviderRemoved } from '../secrets/providers.js'
import { createHash, randomBytes } from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { builtinClient } from './builtin-client.js'
import { fetchWithPolicy } from '../../util.js'
import { ntfyNotifier } from '../notify/push.js'
import { assertRoom, stageBuffer, stageStream, type Staged } from '../../uploads/blobs.js'
import { CtxWeakMap } from '../../rawctx.js'

/** Injectable network: tests replace `net.fetch` with a fake Google. */
export const net = { fetch: (input: string | URL, init?: RequestInit): Promise<Response> => globalThis.fetch(input, init) }
// every Google call gets a timeout; only idempotent reads are retried (a repeated send/POST could duplicate)
const call = (input: string | URL, init: RequestInit = {}, retry = false) => fetchWithPolicy((u, i) => net.fetch(u as string | URL, i), input, init, { retry, timeoutMs: 30_000 })

/** What every account was granted before per-account permissions; migrate() stamps it on rows that have no `granted`. */
export const LEGACY_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/spreadsheets',
]
const GA = 'https://www.googleapis.com/auth/'
export type Service = 'gmail' | 'calendar' | 'drive'
/** Ordered; Gmail offers all four, Calendar (+Tasks) and Drive (+Docs, Sheets) skip `draft`. */
export type Level = 'off' | 'read' | 'draft' | 'full'
export type Perms = Record<Service, Level>
export const LEVELS: Level[] = ['off', 'read', 'draft', 'full']
export const SERVICES: Service[] = ['gmail', 'calendar', 'drive']
export const OFFERED: Record<Service, Level[]> = { gmail: LEVELS, calendar: ['off', 'read', 'full'], drive: ['off', 'read', 'full'] }
export const SERVICE_NAME: Record<Service, string> = { gmail: 'Gmail', calendar: 'Calendar', drive: 'Drive' }
export const LEVEL_NAME: Record<Level, string> = { off: 'Off', read: 'Read', draft: 'Read+draft', full: 'Full' }
export const READ_PERMS: Perms = { gmail: 'read', calendar: 'read', drive: 'read' }
export const FULL_PERMS: Perms = { gmail: 'full', calendar: 'full', drive: 'full' }
/** Scopes a level needs. Google has no draft-but-not-send scope, so Gmail draft and full share gmail.modify (the tool gate tells them apart). */
const SCOPE_TABLE: Record<Service, Partial<Record<Level, string[]>>> = {
  gmail: { read: [`${GA}gmail.readonly`], draft: [`${GA}gmail.modify`], full: [`${GA}gmail.modify`] },
  calendar: { read: [`${GA}calendar.readonly`, `${GA}tasks.readonly`], full: [`${GA}calendar`, `${GA}tasks`] },
  drive: { read: [`${GA}drive.readonly`], full: [`${GA}drive.readonly`, `${GA}drive.file`, `${GA}documents`, `${GA}spreadsheets`] },
}
const SUPER: Record<string, string> = { [`${GA}gmail.readonly`]: `${GA}gmail.modify`, [`${GA}calendar.readonly`]: `${GA}calendar`, [`${GA}tasks.readonly`]: `${GA}tasks` }
const scopesOf = (s: Service, l: Level): string[] => SCOPE_TABLE[s][l] ?? []
/** The scopes sign-in requests for these levels. */
export const scopesFor = (p: Perms): string[] => [...new Set(['openid', `${GA}userinfo.email`, ...SERVICES.flatMap((s) => scopesOf(s, p[s]))])]
/** A row without `perms` (not yet migrated) has the access it always had. */
export const permsOf = (a: Account): Perms => a.perms ?? FULL_PERMS
const granted = (a: Account, scope: string): boolean => { const g = a.granted ?? LEGACY_SCOPES; return g.includes(scope) || g.includes(SUPER[scope] ?? '') }
/** Saved levels that need scopes Google has not granted yet: the row shows "Grant access in Google". */
export const needsGrant = (a: Account): boolean => scopesFor(permsOf(a)).some((s) => !granted(a, s))
/** Throws a tool error unless the account allows `level` for `service` and Google has granted the scopes it needs. */
export function assertAllowed(a: Account, service: Service, level: Level): void {
  const have = permsOf(a)[service]
  if (LEVELS.indexOf(have) < LEVELS.indexOf(level)) throw new Error(`Google account ${a.email} allows ${LEVEL_NAME[have]} for ${SERVICE_NAME[service]}; the owner can change it in ${SETTINGS_PATHS.google}.`)
  if (!scopesOf(service, level).every((s) => granted(a, s))) throw new Error(`Google account ${a.email} has not been granted ${LEVEL_NAME[level]} access to ${SERVICE_NAME[service]} in Google yet: the owner can grant access in ${SETTINGS_PATHS.google}.`)
}
/** Which service a Google API URL belongs to (undefined: not one of ours). */
const serviceOf = (u: URL): Service | undefined =>
  u.hostname === 'gmail.googleapis.com' ? 'gmail' : u.hostname === 'tasks.googleapis.com' || (u.hostname === 'www.googleapis.com' && u.pathname.startsWith('/calendar')) ? 'calendar'
    : ['docs.googleapis.com', 'sheets.googleapis.com'].includes(u.hostname) || (u.hostname === 'www.googleapis.com' && u.pathname.startsWith('/drive')) ? 'drive' : undefined

export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
export const NEED_CREDS = `Add a Google OAuth client (ID and secret) in ${SETTINGS_PATHS.google}, or put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the server's .env`
export const relogin = (a: { email: string }) => `Google sign-in expired for ${a.email}: ask the owner to sign in again in Apps.`
export const GONE = 'That Google account is no longer connected.'

/** Account colors: names the UI maps to its own tokens. A new account takes the first one nobody uses. */
export const PALETTE = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'red', 'amber']
/** id = Google `sub` (the legacy single account keeps the id 'main'); the id is only a key. */
export const HOLD_CHOICES = [0, 10, 30, 90] as const
export type HoldSeconds = (typeof HOLD_CHOICES)[number]
export interface Account { id: string; sub?: string; email: string; label?: string; color: string; refresh: string; connectedAt: number; invalid?: boolean; /** How long a sent email waits so the owner can undo (seconds; default 90). */ holdSeconds?: HoldSeconds; /** Access level per service (missing: Full, the legacy behavior). */ perms?: Perms; /** Scopes Google granted, from the token response. */ granted?: string[] }
export const accounts = (ctx: Ctx) => ctx.store<Account>('google_account')
/** The small public view stamped on cards and outbox entries. */
export interface AcctRef { id: string; email: string; label?: string; color: string }
export const refOf = (a: Account): AcctRef => ({ id: a.id, email: a.email, ...(a.label ? { label: a.label } : {}), color: a.color ?? PALETTE[0]! })
/** "email (label)": how errors and the context block name an account. */
export const choice = (a: { email: string; label?: string }): string => (a.label ? `${a.email} (${a.label})` : a.email)
export const nextColor = (ctx: Ctx): string => {
  const rows = accounts(ctx).list()
  const used = new Set(rows.map((a) => a.color))
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[rows.length % PALETTE.length]!
}
interface ClientRec { id: 'google'; clientId: string; enc: string }
const clients = (ctx: Ctx) => ctx.store<ClientRec>('google_client')
/** Stored OAuth client (Settings) first, then the server's .env, then the built-in default. A secret that cannot be decrypted is treated as absent. */
export const creds = (ctx: Ctx): { id: string; secret: string; source: 'settings' | 'env' | 'builtin' } | undefined => {
  const r = clients(ctx).get('google')
  if (r) {
    try { const secret = open(ctx.cfg.dataRoot, r.enc); rememberSecret(secret); return { id: r.clientId, secret, source: 'settings' } } catch { /* fall through to env */ }
  }
  const id = process.env.GOOGLE_CLIENT_ID, secret = process.env.GOOGLE_CLIENT_SECRET
  if (id && secret) { rememberSecret(secret); return { id, secret, source: 'env' } }
  const b = builtinClient()
  if (!b) return undefined
  rememberSecret(b.secret)
  return { ...b, source: 'builtin' }
}
export const storeClient = (ctx: Ctx, clientId: string, secret: string): void => {
  rememberSecret(secret)
  clients(ctx).put({ id: 'google', clientId, enc: seal(ctx.cfg.dataRoot, secret) })
}
export const removeClient = (ctx: Ctx): void => void clients(ctx).del('google')
/** Removing a secret provider drops a client secret that read from it. */
onProviderRemoved((ctx, provider) => {
  const r = clients(ctx).get('google')
  try { if (r && parseSecretRef(open(ctx.cfg.dataRoot, r.enc))?.provider === provider) removeClient(ctx) } catch { /* unreadable row: leave it */ }
})

// ---- PKCE sign-in state (10 minutes, in memory: a restart just means signing in again) ----
const pending = new CtxWeakMap<Map<string, { verifier: string; redirectUri: string; exp: number }>>()
const b64url = (b: Buffer) => b.toString('base64url')
const PKCE_TTL_MS = 600_000

/** Loopback only: the desktop owns the listener on the owner's machine. */
export function checkRedirect(uri: unknown): string {
  let u: URL
  try { u = new URL(String(uri)) } catch { throw new Error('redirectUri is not a valid URL') }
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || u.pathname !== '/callback' || u.search || u.hash) throw new Error('redirectUri must be a loopback /callback URL')
  return u.toString()
}

const MAX_PENDING = 20
/** `accountId` (Reconnect): that account's address becomes Google's login_hint so the owner lands on the right person. */
export function startAuth(ctx: Ctx, redirectUri: unknown, accountId?: unknown): string {
  const c = creds(ctx)
  if (!c) throw new Error(NEED_CREDS)
  const uri = checkRedirect(redirectUri)
  const acct = accountId === undefined || accountId === null || accountId === '' ? undefined : typeof accountId === 'string' ? accounts(ctx).get(accountId) : undefined
  const hint = acct?.email
  if (accountId !== undefined && accountId !== null && accountId !== '' && !hint) throw new Error(GONE)
  const verifier = b64url(randomBytes(32))
  const state = b64url(randomBytes(16))
  const m = pending.get(ctx) ?? new Map()
  pending.set(ctx, m)
  const now = Date.now()
  for (const [k, v] of m) if (v.exp < now) m.delete(k)
  while (m.size >= MAX_PENDING) m.delete(m.keys().next().value!) // oldest flow goes first
  m.set(state, { verifier, redirectUri: uri, exp: now + PKCE_TTL_MS })
  const q = new URLSearchParams({
    client_id: c.id, redirect_uri: uri, response_type: 'code', scope: scopesFor(acct ? permsOf(acct) : READ_PERMS).join(' '), include_granted_scopes: 'true', access_type: 'offline', prompt: hint ? 'consent' : 'consent select_account',
    code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state, ...(hint ? { login_hint: hint } : {}),
  })
  return `${AUTH_URL}?${q}`
}

export function takeAuth(ctx: Ctx, state: unknown): { verifier: string; redirectUri: string } {
  const m = pending.get(ctx)
  const p = typeof state === 'string' ? m?.get(state) : undefined
  if (typeof state === 'string') m?.delete(state)
  if (!p || p.exp < Date.now()) throw new Error('Sign-in expired or unknown: start again')
  return p
}

// ---- tokens ----
interface TokenResp { access_token?: string; id_token?: string; expires_in?: number; refresh_token?: string; scope?: string; error?: string; error_description?: string }
type Tok = { token?: string; exp: number; inflight?: Promise<string> }
const cache = new CtxWeakMap<Map<string, Tok>>()
const slot = (ctx: Ctx, id: string): Tok => {
  const m = cache.get(ctx) ?? new Map<string, Tok>()
  cache.set(ctx, m)
  const e = m.get(id) ?? { exp: 0 }
  m.set(id, e)
  return e
}
const form = (o: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() }) as RequestInit

export async function tokenRequest(ctx: Ctx, o: Record<string, string>): Promise<TokenResp> {
  const c = creds(ctx)
  if (!c) throw new Error(NEED_CREDS)
  const secret = await derefSecret(ctx, c.secret) // a secret-provider reference is read now, never stored
  rememberSecret(secret)
  const r = await call(TOKEN_URL, form({ client_id: c.id, client_secret: secret, ...o }), true)
  const j = (await r.json().catch(() => ({}))) as TokenResp
  if (!r.ok || j.error) throw Object.assign(new Error(`Google sign-in failed: ${j.error ?? r.status}${j.error_description ? ` (${j.error_description.slice(0, 200)})` : ''}`), { code: j.error })
  return j
}

export function remember(ctx: Ctx, id: string, token: string, expiresIn: number): void {
  Object.assign(slot(ctx, id), { token, exp: Date.now() + expiresIn * 1000 })
}
export const forget = (ctx: Ctx, id: string): void => void cache.get(ctx)?.delete(id)

/** Google's stable `sub` for a token, fire-and-forget: a row signed in before `sub` was stored learns it on its next refresh. */
function learnSub(ctx: Ctx, a: Account, token: string): void {
  if (a.sub) return
  void (async () => {
    const r = await call(USERINFO_URL, { headers: { authorization: `Bearer ${token}` } }, true)
    const sub = ((await r.json().catch(() => ({}))) as { sub?: string }).sub
    const cur = accounts(ctx).get(a.id)
    if (r.ok && sub && cur && !cur.sub) accounts(ctx).put({ ...cur, sub })
  })().catch(() => {})
}

/** Inbox id of an account's reconnect nudge: one per account, so a repeat can never notify twice. */
export const invalidId = (id: string): string => `google-invalid:${id}`

/** Owner nudge once per account (inbox row + phone push); skipped while the row exists, retracted by `saveAccount`. Tap-through is `boathouse://connect/google` (inbox actions are https-only). */
function notifyInvalid(ctx: Ctx, agentId: string, a: Account): void {
  if (ctx.inbox.get(invalidId(a.id))) return
  const title = 'Google needs you to sign in again'
  const summary = `${a.email} was signed out. Reconnect it in ${SETTINGS_PATHS.google}.`
  ctx.inbox.publish({ id: invalidId(a.id), pluginId: 'google', agentId, kind: 'info', title, summary, href: `chat/${agentId}`, actionable: true, actions: [{ id: 'reconnect', label: 'Reconnect', style: 'primary', navigate: `connect:google:${encodeURIComponent(a.id)}` }] })
  void Promise.resolve(ntfyNotifier.push(ctx, agentId, { title, message: summary, click: 'boathouse://connect/google' })).catch(() => {})
}

/** One account's access token, refreshed 60 s before it expires. `invalid_grant` marks only that account for sign-in-again. */
export async function accessToken(ctx: Ctx, id: string, force = false): Promise<string> {
  const e = slot(ctx, id)
  if (!force && e.token && e.exp - 60_000 > Date.now()) return e.token
  e.inflight ??= (async () => {
    const a = accounts(ctx).get(id)
    if (!a) throw new Error(GONE)
    if (a.invalid) throw new Error(relogin(a))
    try {
      const j = await tokenRequest(ctx, { grant_type: 'refresh_token', refresh_token: open(ctx.cfg.dataRoot, a.refresh) })
      if (accounts(ctx).get(id)?.refresh === a.refresh) remember(ctx, id, j.access_token!, j.expires_in ?? 3600) // a Reconnect meanwhile has its own token cached
      learnSub(ctx, a, j.access_token!)
      return j.access_token!
    } catch (err) {
      if ((err as { code?: string }).code === 'invalid_grant') {
        const cur = accounts(ctx).get(id) // re-read: a Reconnect that landed during the refresh has a NEW token that must not be overwritten or marked invalid
        if (!cur || cur.refresh !== a.refresh) throw new Error(cur ? `Google account ${a.email} was just reconnected: try again` : GONE)
        accounts(ctx).put({ ...cur, invalid: true })
        e.token = undefined
        const main = ctx.agents.list().find((x) => x.isMain)
        if (main) {
          ctx.tx.add(main.id, main.currentSessionId, { kind: 'notice', text: `Google needs you to sign in again for ${a.email} ([Reconnect](boathouse://connect/google), or ${SETTINGS_PATHS.google}).` })
          notifyInvalid(ctx, main.id, cur)
        }
        ctx.audit.log('google_invalid_grant', undefined, { email: a.email })
        throw new Error(relogin(a))
      }
      throw err
    }
  })().finally(() => { e.inflight = undefined })
  return e.inflight
}

/** A fresh Google ID token for an account: proof of who the owner is, for a service of theirs that checks Google's signature. Google only sends one when `openid` was granted. */
export async function idToken(ctx: Ctx, id: string): Promise<string> {
  const a = accounts(ctx).get(id)
  if (!a) throw new Error(GONE)
  if (a.invalid) throw new Error(relogin(a))
  let j: TokenResp
  try { j = await tokenRequest(ctx, { grant_type: 'refresh_token', refresh_token: open(ctx.cfg.dataRoot, a.refresh) }) } catch (e) {
    if ((e as { code?: string }).code === 'invalid_grant') await accessToken(ctx, id, true) // marks the account and nudges the owner, then throws
    throw e
  }
  if (!j.id_token) throw new Error(`Google sent no proof of identity for ${a.email}. Reconnect that account in ${SETTINGS_PATHS.google}, then try again.`)
  rememberSecret(j.id_token)
  return j.id_token
}

/**
 * Store a signed-in account. The same person signing in again (by `sub`, else by email, case-insensitive; this includes the legacy
 * 'main' row) updates that row with the new refresh token and clears `invalid`; anyone else is added with the next free color.
 */
export function saveAccount(ctx: Ctx, p: { sub?: string; email: string; refresh: string; granted?: string[] }): Account {
  const rows = accounts(ctx).list()
  const em = p.email.toLowerCase()
  const hit = (p.sub ? rows.find((a) => a.sub === p.sub) : undefined) ?? rows.find((a) => a.email.toLowerCase() === em && (!a.sub || !p.sub || a.sub === p.sub))
  const sealed = sealRefresh(ctx, p.refresh)
  if (hit) {
    const { invalid: _i, ...rest } = hit
    ctx.inbox.retract(invalidId(hit.id))
    return accounts(ctx).put({ ...rest, ...(p.sub ? { sub: p.sub } : {}), email: p.email, refresh: sealed, connectedAt: Date.now(), color: hit.color ?? nextColor(ctx), ...(p.granted ? { granted: p.granted } : {}) })
  }
  return accounts(ctx).put({ id: p.sub ?? p.email, ...(p.sub ? { sub: p.sub } : {}), email: p.email, color: nextColor(ctx), refresh: sealed, connectedAt: Date.now(), perms: READ_PERMS, ...(p.granted ? { granted: p.granted } : {}) })
}

export const sealRefresh = (ctx: Ctx, t: string): string => seal(ctx.cfg.dataRoot, t)

// ---- API calls ----
/** `as: 'file'` streams the body to a temp file in the blob dir (the caller discards it) and returns a `Staged`; `b64json` is for Gmail's `{"data": "<base64url>"}` reply, whose data is decoded on the way so the file is never held whole. */
export interface Call { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: unknown; as?: 'json' | 'text' | 'bytes' | 'file'; b64json?: boolean; maxBytes?: number }

/** The base64url value of the `data` key of a streamed JSON object, decoded chunk by chunk (4-character groups; ASCII, so latin1 is exact). */
export async function* b64Data(body: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  let head = '', inData = false, pend = ''
  for await (const c of body) {
    let s = Buffer.from(c.buffer, c.byteOffset, c.length).toString('latin1')
    if (!inData) {
      head += s
      const m = /"data"\s*:\s*"/.exec(head)
      if (!m) { head = head.slice(-64); continue }
      inData = true
      s = head.slice(m.index + m[0].length)
      head = ''
    }
    const end = s.indexOf('"')
    const part = pend + (end < 0 ? s : s.slice(0, end))
    const whole = end < 0 ? part.length - (part.length % 4) : part.length
    if (whole) yield Buffer.from(part.slice(0, whole), 'base64url')
    pend = part.slice(whole)
    if (end >= 0) break
  }
  if (pend) yield Buffer.from(pend, 'base64url')
}
const toFile = async (ctx: Ctx, r: Response, o: Call): Promise<Staged> => {
  assertRoom(ctx.cfg.dataRoot, Number(r.headers.get('content-length')) || 0)
  const body = r.body as AsyncIterable<Uint8Array> | null
  return body ? stageStream(ctx.cfg.dataRoot, o.b64json ? b64Data(body) : body) : stageBuffer(ctx.cfg.dataRoot, Buffer.alloc(0))
}
/** Default cap for a text body read into memory (a Drive export, a plain file). */
export const TEXT_MAX_BYTES = 5 * 1024 * 1024
/** Reads a text body with a byte cap: past it the read is cancelled and this throws, so a huge body is never held whole. */
export async function readCapped(r: Response, max: number): Promise<string> {
  const declared = Number(r.headers.get('content-length')) || 0
  if (declared > max) { void r.body?.cancel().catch(() => {}); throw new Error(`Google response too large (over ${max} bytes)`) }
  if (!r.body) return ''
  const reader = r.body.getReader()
  const parts: Uint8Array[] = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > max) { await reader.cancel().catch(() => {}); throw new Error(`Google response too large (over ${max} bytes)`) }
    parts.push(value)
  }
  return Buffer.concat(parts).toString('utf8')
}
export async function g(ctx: Ctx, url: string, o: Call, accountId: string): Promise<any> {
  const u = new URL(url)
  for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) u.searchParams.set(k, String(v))
  // Backstop for non-tool callers (widgets, outbox, Gmail trigger): an Off service is refused, and a send needs Full.
  const acct = accounts(ctx).get(accountId), svc = serviceOf(u)
  if (acct && svc) {
    const have = permsOf(acct)[svc]
    if (have === 'off' || (svc === 'gmail' && /\/(messages|drafts)\/send$/.test(u.pathname) && have !== 'full')) throw new Error(`Google account ${acct.email} allows ${LEVEL_NAME[have]} for ${SERVICE_NAME[svc]}; the owner can change it in ${SETTINGS_PATHS.google}.`)
  }
  const go = async (force: boolean) => {
    const token = await accessToken(ctx, accountId, force)
    const method = o.method ?? (o.body === undefined ? 'GET' : 'POST')
    return call(u, { method, headers: { authorization: `Bearer ${token}`, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) }, method === 'GET')
  }
  let r = await go(false)
  if (r.status === 401) r = await go(true)
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } }
    throw new Error(`Google API ${r.status}: ${(j.error?.message ?? r.statusText).slice(0, 300)}`)
  }
  if (r.status === 204) return {}
  if (o.as === 'file') return toFile(ctx, r, o)
  if (o.as === 'bytes') return Buffer.from(await r.arrayBuffer())
  return o.as === 'text' ? readCapped(r, o.maxBytes ?? TEXT_MAX_BYTES) : r.json().catch(() => ({}))
}
