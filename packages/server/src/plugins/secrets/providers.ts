import { OP_REF, parseSecretRef, SECRET_PROVIDER_KIND, SECRET_PROVIDER_NAME, type SecretCheckResult, type SecretProviderBody, type SecretProviderMode, type SecretProviderView } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { HttpError, uid } from '../../util.js'
import { canHide } from '../vault/hide.js'
import { deps, type OpOptions } from '../vault/secure.js'

interface Row { id: string; name: string; mode: SecretProviderMode; account?: string; host?: string; /** sealed service-account or Connect token */ sealed?: string; createdAt: number }
const MAX_PROVIDERS = 10
const coll = (ctx: Ctx) => ctx.store<Row>('secret_providers')
const view = (r: Row): SecretProviderView => ({ id: r.id, name: r.name, kind: SECRET_PROVIDER_KIND, mode: r.mode, ...(r.account ? { account: r.account } : {}), ...(r.host ? { host: r.host } : {}), hasToken: !!r.sealed, createdAt: r.createdAt })
export const listProviders = (ctx: Ctx): SecretProviderView[] => coll(ctx).list().sort((a, b) => a.createdAt - b.createdAt).map(view)

/** Fields to blank when a provider goes away: each plugin that holds references registers one (value text in, '' out). */
const clearers: ((ctx: Ctx, provider: string) => void)[] = []
export const onProviderRemoved = (fn: (ctx: Ctx, provider: string) => void): void => { clearers.push(fn) }

export function addProvider(ctx: Ctx, b: SecretProviderBody): SecretProviderView[] {
  if (!SECRET_PROVIDER_NAME.test(b.name)) throw new HttpError(400, 'Name must be 1 to 40 characters: a-z, 0-9, - or _')
  if (coll(ctx).list().some((r) => r.name === b.name)) throw new HttpError(409, `A provider named "${b.name}" already exists`)
  if (coll(ctx).list().length >= MAX_PROVIDERS) throw new HttpError(400, `At most ${MAX_PROVIDERS} providers`)
  const token = b.token?.trim()
  const account = b.account?.trim()
  let host: string | undefined
  if (b.mode === 'desktop') { if (token || b.host) throw new HttpError(400, 'The 1Password app needs no token or host') }
  else if (!token) throw new HttpError(400, b.mode === 'connect' ? 'A Connect server needs its token' : 'A service account needs its token')
  if (b.mode === 'connect') {
    try { const u = new URL(b.host ?? ''); if (!/^https?:$/.test(u.protocol)) throw 0; host = u.origin } catch { throw new HttpError(400, 'The Connect server address must start with http:// or https://') }
  } else if (b.host) throw new HttpError(400, 'Only a Connect server has a host')
  if (account && (account.length > 200 || /[\s\0]/.test(account) || account.startsWith('-'))) throw new HttpError(400, 'The account must be a shorthand, sign-in address or id')
  coll(ctx).put({ id: uid(), name: b.name, mode: b.mode, ...(account && b.mode === 'desktop' ? { account } : {}), ...(host ? { host } : {}), ...(token ? { sealed: seal(ctx.cfg.dataRoot, token) } : {}), createdAt: Date.now() })
  return listProviders(ctx)
}

/** Removing a provider blanks every field that read from it; 1Password itself is not touched. */
export function removeProvider(ctx: Ctx, id: string): SecretProviderView[] {
  const r = coll(ctx).get(id)
  if (!r) throw new HttpError(404, 'No such provider')
  coll(ctx).del(id)
  for (const fn of clearers) { try { fn(ctx, r.name) } catch { /* one plugin's store must not keep the provider */ } }
  return listProviders(ctx)
}

const optsOf = (ctx: Ctx, r: Row): OpOptions => {
  if (r.mode === 'desktop') return r.account ? { account: r.account } : {}
  const token = open(ctx.cfg.dataRoot, r.sealed!)
  rememberSecret(token)
  return { env: r.mode === 'connect' ? { OP_CONNECT_HOST: r.host!, OP_CONNECT_TOKEN: token } : { OP_SERVICE_ACCOUNT_TOKEN: token } }
}

/** Read one reference through the named provider (45 s limit). The value is handed to the log redactor and returned to the caller only. */
export async function readRef(ctx: Ctx, provider: string, ref: string): Promise<string> {
  const r = coll(ctx).list().find((x) => x.name === provider)
  if (!r) throw new Error(`The secret provider "${provider}" does not exist`)
  if (!OP_REF.test(ref)) throw new Error('The reference must look like op://vault/item/field')
  let v: string
  try { v = await deps.op(ref, optsOf(ctx, r)) } catch (e) { throw new Error(opFailure(e, provider)) }
  if (canHide(v)) rememberSecret(v) // a field that holds "undefined" or "--------" would be hidden in every chat
  return v
}
const opFailure = (e: unknown, provider: string): string => {
  const x = e as { code?: string; killed?: boolean; stderr?: string }
  if (x?.code === 'ENOENT') return 'The 1Password CLI (op) is not installed'
  if (x?.killed) return `${provider} did not answer within 45 seconds`
  const line = String(x?.stderr ?? '').split('\n').find((l) => l.trim())?.replace(/^\[ERROR\]\s*\S*\s*/, '').trim()
  return `${provider} could not read it${line ? `: ${line.slice(0, 160)}` : ''}`
}

/** A credential field's final text: a `{{secret:provider:op://...}}` reference is read now, anything else is returned as it is. */
export async function derefSecret(ctx: Ctx, value: string): Promise<string> {
  const p = parseSecretRef(value)
  return p ? readRef(ctx, p.provider, p.ref) : value
}

/** Resolve once and report only whether it worked. The value is never returned or stored. */
export async function checkRef(ctx: Ctx, provider: string, ref: string): Promise<SecretCheckResult> {
  try { return { ok: true, length: (await readRef(ctx, provider, ref)).length } } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Could not read it' } }
}
