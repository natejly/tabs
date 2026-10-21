import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'
import { HttpError, uid } from '../../util.js'

export const KINDS = ['password', 'api_key', 'card', 'other'] as const
export type SecretKind = (typeof KINDS)[number]
export const MAX_VALUE = 4096, MAX_SECRETS = 200, MAX_NOTE = 500
export const SLUG = /^[a-z0-9_-]{1,40}$/

export interface VaultSecret {
  id: string; name: string; kind: SecretKind
  /** seal(dataRoot, value); never returned by any route. */
  sealed: string
  hint: string
  tools: string[]; sites: string[]; note: string
  useWithoutAsking: boolean; touchid: boolean
  agents: string[]
  /** Seam: later 'op' (1Password CLI) with a `ref` instead of `sealed`. */
  source: 'local'
  createdAt: number; updatedAt: number; lastUsedAt?: number
}
export type PublicSecret = Omit<VaultSecret, 'sealed' | 'source' | 'createdAt' | 'updatedAt'>

/** Where a value comes from. `local` decrypts; an `op` source would run `op read` (not built in v1). */
export interface SecretSource { id: string; get(secret: VaultSecret): Promise<string> }

export const secrets = (ctx: Ctx) => ctx.store<VaultSecret>('vault_secrets')
export const byName = (ctx: Ctx, name: string) => secrets(ctx).list().find((s) => s.name === name)
export const valueOf = (ctx: Ctx, s: VaultSecret): string => open(ctx.cfg.dataRoot, s.sealed)
export const hintOf = (v: string): string => (v.length >= 12 ? `••••${v.slice(-4)}` : '')
export const isTouchid = (s: VaultSecret): boolean => s.kind === 'card' || s.touchid

export const pub = ({ sealed: _s, source: _o, createdAt: _c, updatedAt: _u, ...p }: VaultSecret): PublicSecret => p

export interface SecretInput {
  name?: string; kind?: SecretKind; value?: string; tools?: string[]; sites?: string[]; note?: string
  useWithoutAsking?: boolean; touchid?: boolean; agents?: string[]
}

const list = (v: unknown, what: string, max = 100): string[] => {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || !x || x.length > 200)) throw new HttpError(400, `${what} must be a list of short strings`)
  return [...new Set(v.map((x: string) => x.trim().toLowerCase()).filter(Boolean))]
}

/** A hostname or `*.example.com`; anything else would silently never match. */
const site = (s: string): string => {
  if (!/^(\*\.)?([a-z0-9-]+\.)*[a-z0-9-]+$/.test(s) || s === '*') throw new HttpError(400, `sites must be hostnames like api.example.com or *.example.com, not "${s}"`)
  return s
}

/** Create (no `existing`) or edit. `value` omitted on edit keeps the old one. Enforces limits and the card rules. */
export function upsert(ctx: Ctx, input: SecretInput, existing?: VaultSecret): VaultSecret {
  const all = secrets(ctx)
  const name = input.name ?? existing?.name
  if (!name || !SLUG.test(name)) throw new HttpError(400, 'Name must be 1 to 40 characters: a-z, 0-9, - or _')
  if (all.list().some((s) => s.name === name && s.id !== existing?.id)) throw new HttpError(409, `A secret named "${name}" already exists`)
  if (!existing && all.list().length >= MAX_SECRETS) throw new HttpError(400, `At most ${MAX_SECRETS} secrets`)
  const kind = input.kind ?? existing?.kind ?? 'other'
  if (!KINDS.includes(kind)) throw new HttpError(400, 'Unknown kind')
  const note = input.note ?? existing?.note ?? ''
  if (note.length > MAX_NOTE) throw new HttpError(400, `Note is at most ${MAX_NOTE} characters`)
  let sealed = existing?.sealed, hint = existing?.hint ?? ''
  if (input.value !== undefined) {
    if (typeof input.value !== 'string' || !input.value) throw new HttpError(400, 'Value is required')
    if (Buffer.byteLength(input.value) > MAX_VALUE) throw new HttpError(400, 'Value is at most 4 KB')
    sealed = seal(ctx.cfg.dataRoot, input.value)
    hint = hintOf(input.value)
  }
  if (!sealed) throw new HttpError(400, 'Value is required')
  const touchid = kind === 'card' ? true : (input.touchid ?? existing?.touchid ?? false)
  const now = Date.now()
  return all.put({
    id: existing?.id ?? uid(), name, kind, sealed, hint,
    tools: input.tools !== undefined ? list(input.tools, 'tools') : (existing?.tools ?? []),
    sites: input.sites !== undefined ? list(input.sites, 'sites').map(site) : (existing?.sites ?? []),

    note,
    useWithoutAsking: touchid ? false : (input.useWithoutAsking ?? existing?.useWithoutAsking ?? false),
    touchid,
    agents: input.agents !== undefined ? list(input.agents, 'agents') : (existing?.agents ?? []),
    source: 'local', createdAt: existing?.createdAt ?? now, updatedAt: now,
    ...(existing?.lastUsedAt ? { lastUsedAt: existing.lastUsedAt } : {}),
  })
}
