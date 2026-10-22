import { createHash, randomBytes } from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { assertRoom, stageBuffer, stageStream, type Staged } from '../../uploads/blobs.js'

/** Injectable network: tests replace `net.fetch` with a fake Google. */
export const net = { fetch: (input: string | URL, init?: RequestInit): Promise<Response> => globalThis.fetch(input, init) }

export const SCOPES = [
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
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo'
export const NEED_CREDS = "Add a Google OAuth client (ID and secret) in Apps → Google Workspace, or put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the server's .env"
export const relogin = (a: { email: string }) => `Google sign-in expired for ${a.email}: ask the owner to sign in again in Apps.`
export const GONE = 'That Google account is no longer connected.'

/** Account colors: names the UI maps to its own tokens. A new account takes the first one nobody uses. */
export const PALETTE = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'red', 'amber']
/** id = Google `sub` (the legacy single account keeps the id 'main'); the id is only a key. */
export const HOLD_CHOICES = [0, 10, 30, 90] as const
export type HoldSeconds = (typeof HOLD_CHOICES)[number]
export interface Account { id: string; sub?: string; email: string; label?: string; color: string; refresh: string; connectedAt: number; invalid?: boolean; /** How long a sent email waits so the owner can undo (seconds; default 90). */ holdSeconds?: HoldSeconds }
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
/** Stored OAuth client (Settings) first, then the server's .env. A secret that cannot be decrypted is treated as absent. */
export const creds = (ctx: Ctx): { id: string; secret: string; source: 'settings' | 'env' } | undefined => {
  const r = clients(ctx).get('google')
  if (r) {
    try { const secret = open(ctx.cfg.dataRoot, r.enc); rememberSecret(secret); return { id: r.clientId, secret, source: 'settings' } } catch { /* fall through to env */ }
  }
  const id = process.env.GOOGLE_CLIENT_ID, secret = process.env.GOOGLE_CLIENT_SECRET
  if (!id || !secret) return undefined
  rememberSecret(secret)
  return { id, secret, source: 'env' }
}
export const storeClient = (ctx: Ctx, clientId: string, secret: string): void => {
  rememberSecret(secret)
  clients(ctx).put({ id: 'google', clientId, enc: seal(ctx.cfg.dataRoot, secret) })
}
export const removeClient = (ctx: Ctx): void => void clients(ctx).del('google')

// ---- PKCE sign-in state (10 minutes, in memory: a restart just means signing in again) ----
const pending = new WeakMap<Ctx, Map<string, { verifier: string; redirectUri: string; exp: number }>>()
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
  const hint = accountId === undefined || accountId === null || accountId === '' ? undefined : typeof accountId === 'string' ? accounts(ctx).get(accountId)?.email : undefined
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
    client_id: c.id, redirect_uri: uri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: hint ? 'consent' : 'consent select_account',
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
interface TokenResp { access_token?: string; expires_in?: number; refresh_token?: string; error?: string; error_description?: string }
type Tok = { token?: string; exp: number; inflight?: Promise<string> }
const cache = new WeakMap<Ctx, Map<string, Tok>>()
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
  const r = await net.fetch(TOKEN_URL, form({ client_id: c.id, client_secret: c.secret, ...o }))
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
    const r = await net.fetch(USERINFO_URL, { headers: { authorization: `Bearer ${token}` } })
    const sub = ((await r.json().catch(() => ({}))) as { sub?: string }).sub
    const cur = accounts(ctx).get(a.id)
    if (r.ok && sub && cur && !cur.sub) accounts(ctx).put({ ...cur, sub })
  })().catch(() => {})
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
        if (main) ctx.tx.add(main.id, main.currentSessionId, { kind: 'notice', text: `Google needs you to sign in again for ${a.email} (Apps → Google Workspace).` })
        ctx.audit.log('google_invalid_grant', undefined, { email: a.email })
        throw new Error(relogin(a))
      }
      throw err
    }
  })().finally(() => { e.inflight = undefined })
  return e.inflight
}

/**
 * Store a signed-in account. The same person signing in again (by `sub`, else by email, case-insensitive; this includes the legacy
 * 'main' row) updates that row with the new refresh token and clears `invalid`; anyone else is added with the next free color.
 */
export function saveAccount(ctx: Ctx, p: { sub?: string; email: string; refresh: string }): Account {
  const rows = accounts(ctx).list()
  const em = p.email.toLowerCase()
  const hit = (p.sub ? rows.find((a) => a.sub === p.sub) : undefined) ?? rows.find((a) => a.email.toLowerCase() === em && (!a.sub || !p.sub || a.sub === p.sub))
  const sealed = sealRefresh(ctx, p.refresh)
  if (hit) {
    const { invalid: _i, ...rest } = hit
    return accounts(ctx).put({ ...rest, ...(p.sub ? { sub: p.sub } : {}), email: p.email, refresh: sealed, connectedAt: Date.now(), color: hit.color ?? nextColor(ctx) })
  }
  return accounts(ctx).put({ id: p.sub ?? p.email, ...(p.sub ? { sub: p.sub } : {}), email: p.email, color: nextColor(ctx), refresh: sealed, connectedAt: Date.now() })
}

export const sealRefresh = (ctx: Ctx, t: string): string => seal(ctx.cfg.dataRoot, t)

// ---- API calls ----
/** `as: 'file'` streams the body to a temp file in the blob dir (the caller discards it) and returns a `Staged`; `b64json` is for Gmail's `{"data": "<base64url>"}` reply, whose data is decoded on the way so the file is never held whole. */
export interface Call { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: unknown; as?: 'json' | 'text' | 'bytes' | 'file'; b64json?: boolean }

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
export async function g(ctx: Ctx, url: string, o: Call, accountId: string): Promise<any> {
  const u = new URL(url)
  for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) u.searchParams.set(k, String(v))
  const go = async (force: boolean) => {
    const token = await accessToken(ctx, accountId, force)
    return net.fetch(u, { method: o.method ?? (o.body === undefined ? 'GET' : 'POST'), headers: { authorization: `Bearer ${token}`, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) })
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
  return o.as === 'text' ? r.text() : r.json().catch(() => ({}))
}
