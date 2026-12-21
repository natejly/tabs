/** Secret providers (1Password through the `op` CLI) and the references that read from them. A reference is text in an ordinary credential field; the value it names is read when needed and never stored. */

export const SECRET_PROVIDER_KIND = '1password'
/** How `op` signs in: the desktop app's session, a service account token, or a self-hosted Connect server. */
export type SecretProviderMode = 'desktop' | 'service-account' | 'connect'
export const SECRET_PROVIDER_MODES: readonly { value: SecretProviderMode; label: string }[] = [
  { value: 'desktop', label: '1Password app (this Mac)' },
  { value: 'service-account', label: 'Service account' },
  { value: 'connect', label: 'Connect server' },
]
export const SECRET_PROVIDER_NAME = /^[a-z0-9_-]{1,40}$/
export const OP_REF = /^op:\/\/[^\s{}]{1,500}$/

export interface SecretProviderView {
  id: string
  name: string
  kind: typeof SECRET_PROVIDER_KIND
  mode: SecretProviderMode
  /** Account shorthand, sign-in address or id (desktop mode). */
  account?: string
  /** Connect server address (connect mode). */
  host?: string
  /** A sealed token is stored (never returned). */
  hasToken: boolean
  createdAt: number
}
export interface SecretProviderBody { name: string; mode: SecretProviderMode; account?: string; host?: string; token?: string }
export interface SecretCheckResult { ok: boolean; error?: string; length?: number }

/** `{{secret:<provider>:op://vault/item/field}}`: the text a credential field holds instead of a value. */
export const SECRET_REF = /^\{\{secret:([a-z0-9_-]{1,40}):(op:\/\/[^\s{}]{1,500})\}\}$/
export const secretRefText = (provider: string, ref: string): string => `{{secret:${provider}:${ref}}}`
export function parseSecretRef(v: unknown): { provider: string; ref: string } | undefined {
  const m = typeof v === 'string' ? SECRET_REF.exec(v) : null
  return m ? { provider: m[1]!, ref: m[2]! } : undefined
}
