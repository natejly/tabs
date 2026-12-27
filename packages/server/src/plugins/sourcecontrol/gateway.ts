// The forge allowlist for token hosts: every call a driver makes goes through `forgeCall`. It sends the owner's token only to the provider's own API host, only to a fixed endpoint
// template (hosts.ts), never follows a redirect off that host, and logs each use without the value. Drivers pass ids; a Bot never passes a path.
import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { rememberSecret } from '../../redact.js'
import { HOSTS, matchTemplate, type Method, type TokenKind } from './hosts.js'
import { enabled, tokenFor } from './tokens.js'

export class ForgeCallError extends Error { constructor(msg: string, readonly status = 0) { super(msg) } }
export const deps = { fetch: (url: string, init: RequestInit): Promise<Response> => globalThis.fetch(url, init) }
let live: Ctx | undefined
export const bindGateway = (ctx: Ctx): void => { live = ctx }

export interface Call { method?: Method; path: string; query?: Record<string, string | number | undefined>; body?: unknown; accept?: string; host?: string; /** A finished Bitbucket step log redirects to storage: read a redirect off the API host with no credential (GET only). */ offsite?: boolean }
export interface Reply { status: number; headers: Headers; text: string }
const MAX_BYTES = 4 * 1024 * 1024
const MAX_HOPS = 3

export const hasToken = async (kind: TokenKind, host?: string): Promise<boolean> => !!(await tokenFor(kind, host ?? Object.keys(HOSTS[kind].rest?.hosts ?? {})[0] ?? '', live))

export async function forgeCall(kind: TokenKind, call: Call): Promise<Reply> {
  const def = HOSTS[kind]
  if (!def.rest) throw new ForgeCallError(`${def.label} has no token calls`)
  if (!live || !enabled(live)) throw new ForgeCallError(`Source control tokens are off. The owner can turn them on in ${SETTINGS_PATHS.gitHosts}.`)
  const host = call.host ?? Object.keys(def.rest.hosts)[0]!
  const root = def.rest.hosts[host]
  if (!root) throw new ForgeCallError(`${def.label} lives on ${Object.keys(def.rest.hosts).join(' and ')}, not ${host.slice(0, 80)}`) // the token goes to the provider's own hosts only
  const method = call.method ?? 'GET'
  const template = matchTemplate(kind, method, call.path)
  if (!template) throw new ForgeCallError(`${def.label} ${method} ${call.path.slice(0, 80)} is not an allowed call`)
  const tok = await tokenFor(kind, host, live)
  if (!tok) throw new ForgeCallError(`${def.label} has no token. Save one in ${SETTINGS_PATHS.gitHosts}, or set ${def.env[0]} on the server.`, 401)
  const origin = new URL(root).origin, prefix = new URL(root).pathname.replace(/\/$/, '')
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(call.query ?? {})) { if (v === undefined) continue; if (!/^[\w.[\]-]{1,40}$/.test(k) || String(v).length > 500) throw new ForgeCallError('That query is not allowed'); q.set(k, String(v)) }
  const auth = tok.email ? `Basic ${Buffer.from(`${tok.email}:${tok.token}`).toString('base64')}` : `Bearer ${tok.token}`
  rememberSecret(auth)
  live.audit.log('source_token_used', undefined, { kind, host, method, template: template.replace(/^\^|\$$/g, '').slice(0, 120), source: tok.source }) // never the token
  const body = call.body === undefined ? undefined : JSON.stringify(call.body)
  let url = `${root}${call.path}${q.size ? `?${q}` : ''}`
  for (let hop = 0; ; hop++) {
    let r: Response
    try {
      r = await deps.fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(30_000), headers: { authorization: auth, accept: call.accept ?? 'application/json', 'user-agent': 'tabs', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body } : {}) })
    } catch (e) { throw new ForgeCallError(`Could not reach ${def.label}: ${(e as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}`) }
    if (r.status >= 300 && r.status < 400) {
      // A redirect is followed only within this API on this host, and only where it keeps the method safe (a read, or 307/308).
      const loc = r.headers.get('location')
      const to = loc ? URL.parse(loc, url) : null
      if (call.offsite && method === 'GET' && to?.protocol === 'https:' && !to.username && !to.password && to.origin !== origin && hop < MAX_HOPS) {
        const o = await deps.fetch(to.href, { redirect: 'manual', signal: AbortSignal.timeout(30_000), headers: { accept: call.accept ?? 'text/plain', 'user-agent': 'tabs' } }).catch(() => undefined) // no authorization header leaves for another host
        if (!o?.ok) throw new ForgeCallError(`${def.label} sent the log somewhere that could not be read`, o?.status ?? 0)
        return { status: o.status, headers: o.headers, text: (await o.text()).slice(0, MAX_BYTES) }
      }
      if (hop >= MAX_HOPS || !to || to.origin !== origin || to.username || to.password || !to.pathname.startsWith(`${prefix}/`) || (method !== 'GET' && r.status !== 307 && r.status !== 308)) throw new ForgeCallError(`${def.label} sent a redirect that was not followed`, r.status)
      url = to.href
      continue
    }
    const text = (await r.text()).slice(0, MAX_BYTES)
    if (r.status === 401) throw new ForgeCallError(`${def.label} refused the token. Replace it in ${SETTINGS_PATHS.gitHosts}.`, 401)
    if (r.status === 403) throw new ForgeCallError(`${def.label} says the token may not do that (403). Check its scopes.`, 403)
    if (r.status === 429) throw new ForgeCallError(`${def.label} is rate limiting this token. Try again later.`, 429)
    if (r.status < 200 || r.status >= 300) throw new ForgeCallError(`${def.label} answered ${r.status}${r.status === 404 ? ' (not found)' : ''}: ${text.replace(/\s+/g, ' ').slice(0, 160)}`, r.status)
    return { status: r.status, headers: r.headers, text }
  }
}
export async function forgeJson<T = unknown>(kind: TokenKind, call: Call): Promise<T> {
  const r = await forgeCall(kind, call)
  if (!r.text.trim()) return undefined as T
  try { return JSON.parse(r.text) as T } catch { throw new ForgeCallError(`${HOSTS[kind].label} answered with something that is not JSON`) }
}
