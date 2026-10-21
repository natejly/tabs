import { createHash, randomBytes } from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'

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
export const NEED_CREDS = "Add Google client credentials to the server's .env"
export const RELOGIN = 'Google sign-in expired: ask the owner to sign in again in Apps.'

export interface Account { id: 'main'; email: string; refresh: string; connectedAt: number; invalid?: boolean }
export const accounts = (ctx: Ctx) => ctx.store<Account>('google_account')
export const account = (ctx: Ctx): Account | undefined => accounts(ctx).get('main')
export const creds = (): { id: string; secret: string } | undefined => {
  const id = process.env.GOOGLE_CLIENT_ID, secret = process.env.GOOGLE_CLIENT_SECRET
  return id && secret ? { id, secret } : undefined
}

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

export function startAuth(ctx: Ctx, redirectUri: unknown): string {
  const c = creds()
  if (!c) throw new Error(NEED_CREDS)
  const uri = checkRedirect(redirectUri)
  const verifier = b64url(randomBytes(32))
  const state = b64url(randomBytes(16))
  const m = pending.get(ctx) ?? new Map()
  pending.set(ctx, m)
  const now = Date.now()
  for (const [k, v] of m) if (v.exp < now) m.delete(k)
  m.set(state, { verifier, redirectUri: uri, exp: now + PKCE_TTL_MS })
  const q = new URLSearchParams({
    client_id: c.id, redirect_uri: uri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent',
    code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state,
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
const cache = new WeakMap<Ctx, { token?: string; exp: number; inflight?: Promise<string> }>()
const form = (o: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() }) as RequestInit

export async function tokenRequest(o: Record<string, string>): Promise<TokenResp> {
  const c = creds()
  if (!c) throw new Error(NEED_CREDS)
  const r = await net.fetch(TOKEN_URL, form({ client_id: c.id, client_secret: c.secret, ...o }))
  const j = (await r.json().catch(() => ({}))) as TokenResp
  if (!r.ok || j.error) throw Object.assign(new Error(`Google sign-in failed: ${j.error ?? r.status}${j.error_description ? ` (${j.error_description.slice(0, 200)})` : ''}`), { code: j.error })
  return j
}

export function remember(ctx: Ctx, token: string, expiresIn: number): void {
  const e = cache.get(ctx) ?? { exp: 0 }
  cache.set(ctx, Object.assign(e, { token, exp: Date.now() + expiresIn * 1000 }))
}
export const forget = (ctx: Ctx): void => void cache.delete(ctx)

/** The access token, refreshed 60 s before it expires. `invalid_grant` marks the account for sign-in-again. */
export async function accessToken(ctx: Ctx, force = false): Promise<string> {
  const e = cache.get(ctx) ?? { exp: 0 }
  cache.set(ctx, e)
  if (!force && e.token && e.exp - 60_000 > Date.now()) return e.token
  e.inflight ??= (async () => {
    const a = account(ctx)
    if (!a || a.invalid) throw new Error(RELOGIN)
    try {
      const j = await tokenRequest({ grant_type: 'refresh_token', refresh_token: open(ctx.cfg.dataRoot, a.refresh) })
      remember(ctx, j.access_token!, j.expires_in ?? 3600)
      return j.access_token!
    } catch (err) {
      if ((err as { code?: string }).code === 'invalid_grant') {
        accounts(ctx).put({ ...a, invalid: true })
        e.token = undefined
        const main = ctx.agents.list().find((x) => x.isMain)
        if (main) ctx.tx.add(main.id, main.currentSessionId, { kind: 'notice', text: 'Google needs you to sign in again (Apps → Google Workspace).' })
        ctx.audit.log('google_invalid_grant', undefined, {})
        throw new Error(RELOGIN)
      }
      throw err
    }
  })().finally(() => { e.inflight = undefined })
  return e.inflight
}

export const sealRefresh = (ctx: Ctx, t: string): string => seal(ctx.cfg.dataRoot, t)

// ---- API calls ----
export interface Call { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: unknown; as?: 'json' | 'text' | 'bytes'; /** Refuse a body over this many bytes: by Content-Length before reading, and by aborting the stream past it. */ max?: number }

async function capped(r: Response, max: number): Promise<Buffer> {
  const tooBig = () => new Error(`That file is too large to read (over ${Math.round(max / 1048576)} MB).`)
  if (Number(r.headers.get('content-length')) > max) { void r.body?.cancel().catch(() => {}); throw tooBig() }
  const chunks: Uint8Array[] = []
  let n = 0
  const reader = r.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > max) { void reader.cancel().catch(() => {}); throw tooBig() }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}
export async function g(ctx: Ctx, url: string, o: Call = {}): Promise<any> {
  const u = new URL(url)
  for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) u.searchParams.set(k, String(v))
  const go = async (force: boolean) => {
    const token = await accessToken(ctx, force)
    return net.fetch(u, { method: o.method ?? (o.body === undefined ? 'GET' : 'POST'), headers: { authorization: `Bearer ${token}`, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) })
  }
  let r = await go(false)
  if (r.status === 401) r = await go(true)
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } }
    throw new Error(`Google API ${r.status}: ${(j.error?.message ?? r.statusText).slice(0, 300)}`)
  }
  if (r.status === 204) return {}
  if (o.max !== undefined) {
    const b = await capped(r, o.max)
    return o.as === 'bytes' ? b : o.as === 'text' ? b.toString('utf8') : (() => { try { return JSON.parse(b.toString('utf8')) } catch { return {} } })()
  }
  if (o.as === 'bytes') return Buffer.from(await r.arrayBuffer())
  return o.as === 'text' ? r.text() : r.json().catch(() => ({}))
}

