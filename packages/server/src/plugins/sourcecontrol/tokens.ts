// The token store (T3 Settings > Source control & issues). One token per provider and host, from three sources in this order:
//   1. saved here: sealed at rest with the data root key, or a secret reference (`{{secret:<provider>:op://...}}`, read from 1Password when used and never stored);
//   2. the server's environment variables;
//   3. the provider's own sign-in (Cursor Origin only: `origin auth token`).
// Tokens are owner secrets: Bots never see one, the routes return only the last 4 characters, and the whole block is off until the owner turns it on.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { parseSecretRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { HttpError, uid } from '../../util.js'
import { derefSecret, onProviderRemoved, readRef } from '../secrets/providers.js'
import { HOSTS, isKind, type TokenKind } from './hosts.js'

export interface Row { id: string; kind: TokenKind; host: string; /** sealed: the token, or a secret reference's text */ sealed: string; email?: string; last4: string; createdAt: number }
export type Source = 'saved' | 'reference' | 'env' | 'cli' | 'none'
export interface HostView { kind: TokenKind; label: string; signIn: string; env: string[]; unverified: boolean; email: boolean; hosts: string[]; host: string; source: Source; last4?: string; emailSaved?: string; rest: boolean }

/** Test seams: the `origin` command and the process environment. */
export const deps = {
  env: (): NodeJS.ProcessEnv => process.env,
  origin: async (): Promise<string> => String((await promisify(execFile)('origin', ['auth', 'token'], { timeout: 15_000, maxBuffer: 64 * 1024, env: { ...process.env, NO_COLOR: '1' } })).stdout).trim(),
}

let live: Ctx | undefined
export const bind = (ctx: Ctx): void => { live = ctx }
const coll = (ctx: Ctx) => ctx.store<Row>('source_tokens')
/** The owner's switch for the whole block. Off by default: nothing below reads a token or sends one anywhere while it is off. */
export const enabled = (ctx: Ctx | undefined = live): boolean => { try { return ctx?.settings.pluginSetting('sourcecontrol', 'tokens') === true } catch { return false } }

const hostsOf = (kind: TokenKind): string[] => Object.keys(HOSTS[kind].rest?.hosts ?? {})
const defaultHost = (kind: TokenKind): string => hostsOf(kind)[0] ?? ''
const last4 = (s: string): string => s.slice(-4)

function envToken(kind: TokenKind): { token: string; email?: string } | undefined {
  const e = deps.env()
  if (kind === 'bitbucket') {
    if (e.TABS_BITBUCKET_ACCESS_TOKEN) return { token: e.TABS_BITBUCKET_ACCESS_TOKEN }
    if (e.TABS_BITBUCKET_EMAIL && e.TABS_BITBUCKET_API_TOKEN) return { token: e.TABS_BITBUCKET_API_TOKEN, email: e.TABS_BITBUCKET_EMAIL }
    return undefined
  }
  const name = HOSTS[kind].env[0]
  return name && e[name] ? { token: e[name]! } : undefined
}

export function view(ctx: Ctx): HostView[] {
  const rows = coll(ctx).list()
  return Object.values(HOSTS).map((d): HostView => {
    const hosts = hostsOf(d.kind)
    const mine = rows.filter((r) => r.kind === d.kind)
    const saved = mine[0]
    let sealedText = ''
    if (saved) { try { sealedText = open(ctx.cfg.dataRoot, saved.sealed) } catch { /* unreadable: shown as not saved */ } }
    const source: Source = saved && sealedText ? (parseSecretRef(sealedText) ? 'reference' : 'saved') : envToken(d.kind) ? 'env' : d.kind === 'origin' ? 'cli' : 'none'
    return { kind: d.kind, label: d.label, signIn: d.signIn, env: d.env, unverified: d.unverified, email: !!d.email, hosts, host: saved?.host ?? defaultHost(d.kind), source, ...(saved && sealedText ? { last4: saved.last4, ...(saved.email ? { emailSaved: saved.email } : {}) } : {}), rest: !!d.rest }
  })
}

const TOKEN_OK = /^[^\s\0]{8,2000}$/
export async function save(ctx: Ctx, b: { kind: string; host?: string; token: string; email?: string }): Promise<HostView[]> {
  if (!isKind(b.kind)) throw new HttpError(400, 'Unknown source control host')
  const d = HOSTS[b.kind]
  const host = b.host || defaultHost(d.kind)
  if (d.rest ? !hostsOf(d.kind).includes(host) : host !== '') throw new HttpError(400, `${d.label} tokens can only be used with ${hostsOf(d.kind).join(' or ')}`)
  const email = b.email?.trim()
  if (email && (!d.email || !/^[^\s@]{1,100}@[^\s@]{1,200}$/.test(email))) throw new HttpError(400, d.email ? 'That is not an email address' : `${d.label} takes no email`)
  const text = b.token.trim()
  if (!TOKEN_OK.test(text)) throw new HttpError(400, 'The token must be 8 to 2000 characters with no spaces')
  const ref = parseSecretRef(text)
  let tail: string
  if (ref) {
    try { tail = last4(await readRef(ctx, ref.provider, ref.ref)) } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'Could not read that reference') } // checked now, so a wrong one is told now
  } else { rememberSecret(text); tail = last4(text) }
  for (const r of coll(ctx).list().filter((x) => x.kind === d.kind)) coll(ctx).del(r.id)
  coll(ctx).put({ id: uid(), kind: d.kind, host, sealed: seal(ctx.cfg.dataRoot, text), ...(email ? { email } : {}), last4: tail, createdAt: Date.now() })
  ctx.audit.log('source_token_saved', undefined, { kind: d.kind, host, reference: !!ref, by: 'owner' }) // never the value
  return view(ctx)
}
export function clear(ctx: Ctx, kind: string): HostView[] {
  if (!isKind(kind)) throw new HttpError(400, 'Unknown source control host')
  for (const r of coll(ctx).list().filter((x) => x.kind === kind)) coll(ctx).del(r.id)
  ctx.audit.log('source_token_cleared', undefined, { kind, by: 'owner' })
  return view(ctx)
}

let originCache: { at: number; token: string } | undefined
/** The token for a provider and host, or undefined. Needs the owner's switch on. */
export async function tokenFor(kind: TokenKind, host: string, ctx: Ctx | undefined = live): Promise<{ token: string; email?: string; source: Source } | undefined> {
  if (!ctx || !enabled(ctx)) return undefined
  const row = coll(ctx).list().find((r) => r.kind === kind && r.host === host)
  if (row) {
    try {
      const token = await derefSecret(ctx, open(ctx.cfg.dataRoot, row.sealed))
      rememberSecret(token)
      return { token, ...(row.email ? { email: row.email } : {}), source: parseSecretRef(open(ctx.cfg.dataRoot, row.sealed)) ? 'reference' : 'saved' }
    } catch { return undefined }
  }
  const e = envToken(kind)
  if (e) { rememberSecret(e.token); return { ...e, source: 'env' } }
  if (kind === 'origin') {
    if (originCache && Date.now() - originCache.at < 300_000) return { token: originCache.token, source: 'cli' }
    try { const token = await deps.origin(); if (token) { rememberSecret(token); originCache = { at: Date.now(), token }; return { token, source: 'cli' } } } catch { /* not signed in */ }
  }
  return undefined
}
export const forgetOrigin = (): void => { originCache = undefined }

/** `GH_TOKEN` or `GITLAB_TOKEN` for a gh or glab call, from a token saved here (not the environment: that already reaches the CLI). */
export async function cliEnvFor(kind: 'github' | 'gitlab'): Promise<Record<string, string>> {
  const name = HOSTS[kind].cliEnv
  if (!live || !name || !enabled(live) || !coll(live).list().some((r) => r.kind === kind)) return {}
  const t = await tokenFor(kind, '', live)
  return t && t.source !== 'env' ? { [name]: t.token } : {}
}

/** Removing a 1Password account drops the saved tokens that read from it (the host then shows "none" until a new token is saved). */
onProviderRemoved((ctx, provider) => {
  for (const r of coll(ctx).list()) {
    let v = ''
    try { v = open(ctx.cfg.dataRoot, r.sealed) } catch { continue }
    if (parseSecretRef(v)?.provider === provider) coll(ctx).del(r.id)
  }
})
