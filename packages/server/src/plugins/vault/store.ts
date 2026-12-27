import type { Ctx } from '../../ctx.js'
import { rememberSecret } from '../../redact.js'
import { HttpError, uid } from '../../util.js'
import { readRef } from '../secrets/providers.js'
import { deps, openV, sealV } from './secure.js'

export const KINDS = ['password', 'api_key', 'login', 'card', 'contact', 'other'] as const
export type SecretKind = (typeof KINDS)[number]
export const MAX_VALUE = 4096, MAX_SECRETS = 200, MAX_NOTE = 500
export const SLUG = /^[a-z0-9_-]{1,40}$/
/** Structured kinds: the allowed field names. Others hold one value (field `value`). */
export const FIELDS: Partial<Record<SecretKind, readonly string[]>> = {
  login: ['username', 'password', 'url'], card: ['number', 'name', 'expiry', 'cvc'], contact: ['name', 'email', 'phone', 'address'],
}
/** The field `{{vault:name}}` and vault_fill use when none is named. */
export const DEFAULT_FIELD: Partial<Record<SecretKind, string>> = { login: 'password', card: 'number', contact: 'name' }
export const MAX_REF = 500

export interface VaultSecret {
  id: string; name: string; kind: SecretKind
  /** sealV(value, or JSON of the fields); '' for a 1Password entry. Never returned by any route. */
  sealed: string
  /** Names of the sealed fields (no values). Missing on single-value secrets and on cards saved before cards had fields (one `number`). */
  fields?: string[]
  hint: string
  tools: string[]; sites: string[]; note: string
  useWithoutAsking: boolean; touchid: boolean
  agents: string[]
  /** `op`: the value is never stored, `ref` (op://vault/item/field) is read with the 1Password CLI at use time. */
  source: 'local' | 'op'
  ref?: string
  /** Named secret provider (plugins/secrets) the `op` entry is read through; none = this Mac's 1Password app. */
  provider?: string
  createdAt: number; updatedAt: number; lastUsedAt?: number
}
export type PublicSecret = Omit<VaultSecret, 'sealed' | 'createdAt' | 'updatedAt'>

export const secrets = (ctx: Ctx) => ctx.store<VaultSecret>('vault_secrets')
export const byName = (ctx: Ctx, name: string) => secrets(ctx).list().find((s) => s.name === name)
export const fieldList = (s: Pick<VaultSecret, 'kind' | 'fields' | 'source'>): string[] => s.fields ?? (s.kind === 'card' && s.source === 'local' ? ['number'] : ['value'])
export const hintOf = (v: string): string => (v.length >= 12 ? `••••${v.slice(-4)}` : '')

/** What a form, an export or a script writes for "no value". */
const NOTHING = /^(?:null|undefined|none|n\/a|true|false)$/i
/**
 * Whether hiding `v` leaves ordinary text alone. Every value, and every encoded form of it, must pass before anything looks for it.
 * The limit is 3 characters: a card's security code is the shortest real secret there is, and one or two ("a", "ok", "{}", "[]") are in every text. Those of 3 to 5 are matched as whole tokens only (resolve.ts).
 * Longer ones fail too when they say "no value", or are only spaces or signs that text is full of ("===", an indent, a masked "********").
 */
export function canHide(v: string): boolean {
  const s = v.trim()
  return s.length >= 3 && !NOTHING.test(s) && (/[\p{L}\p{N}]/u.test(s) || (s.length >= 6 && new Set(s).size >= 3))
}
/** The values hidden everywhere (logs, transcripts, memory). Not a login's username or website: those are the owner's email and public addresses, and hiding them would blank them out of every chat. The call that fills one still scrubs it (VaultHooks.scrub). */
export const hiddenOf = (kind: SecretKind, f: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(f).filter(([k, v]) => (kind !== 'login' || k === 'password') && canHide(v)))

/** Field values of a local secret. Every opened secret value is handed to the log redactor. */
export function fieldsOf(ctx: Ctx, s: VaultSecret): Record<string, string> {
  if (s.source === 'op') throw new Error('A 1Password entry is read when it is used')
  const plain = openV(ctx, s.sealed)
  const out: Record<string, string> = s.fields ? JSON.parse(plain) : { [fieldList(s)[0]!]: plain }
  for (const v of Object.values(hiddenOf(s.kind, out))) rememberSecret(v)
  return out
}
/** Like fieldsOf, and reads a 1Password entry with `op read`. */
export async function load(ctx: Ctx, s: VaultSecret): Promise<Record<string, string>> {
  if (s.source !== 'op') return fieldsOf(ctx, s)
  const v = s.provider ? await readRef(ctx, s.provider, s.ref!) : await deps.op(s.ref!)
  if (canHide(v)) rememberSecret(v)
  return { value: v }
}
/** One field, default per kind. Throws when this secret has no such field. */
export function fieldKey(s: VaultSecret, f?: string): string {
  const k = f || DEFAULT_FIELD[s.kind] || 'value'
  if (!fieldList(s).includes(k)) throw new Error(`Secret '${s.name}' has no field '${k}'`)
  return k
}
const show = (s: VaultSecret, f: Record<string, string>): string => (s.fields ? Object.entries(f).map(([k, v]) => `${k}: ${v}`).join('\n') : Object.values(f)[0]!)
/** What reveal shows: the value, or `field: value` lines. */
export const textOf = async (ctx: Ctx, s: VaultSecret): Promise<string> => show(s, await load(ctx, s))
/** Sync form for local secrets. */
export const valueOf = (ctx: Ctx, s: VaultSecret): string => show(s, fieldsOf(ctx, s))

/** Enough of a username to know the account, never all of it: "s•••k@example.com". `n` letters from its start; all of it once there are no more to add. */
function mask(f: Record<string, string>, n = 1): string {
  const u = f.username!, at = u.lastIndexOf('@'), who = [...(at > 0 ? u.slice(0, at) : u)], domain = at > 0 ? u.slice(at, at + 64) : ''
  if (n > 1 && n >= who.length) return `${who.join('')}${domain}`
  const end = `${who.length > 4 ? who.at(-1) : ''}${domain}`
  return `${who.slice(0, n).join('')}•••${f.password && end.includes(f.password) ? '' : end}`
}
const MASK_MAX = 40
/**
 * Every secret's hint as the owner sees it, by id. Logins whose usernames would read the same show more of the start until they do not ("al•••@x", "an•••@x").
 * Worked out when it is shown, because adding or deleting a login changes the others'. A username with the password in it is never shown longer.
 */
export function hintsOf(ctx: Ctx, all = secrets(ctx).list()): Map<string, string> {
  const out = new Map(all.map((s) => [s.id, s.hint]))
  const same = new Map<string, { id: string; f: Record<string, string>; user: string }[]>()
  for (const s of all) {
    if (s.kind !== 'login' || !s.fields?.includes('username')) continue
    try {
      const f = fieldsOf(ctx, s), k = mask(f).toLowerCase()
      same.set(k, [...(same.get(k) ?? []), { id: s.id, f, user: f.username!.toLowerCase() }])
    } catch { /* unreadable: the saved hint stays */ }
  }
  for (const l of same.values()) for (const a of l) {
    const others = l.filter((b) => b.user !== a.user)
    const most = a.f.password && a.user.includes(a.f.password.toLowerCase()) ? 1 : MASK_MAX
    let n = 1
    while (n < most && others.some((b) => mask(b.f, n).toLowerCase() === mask(a.f, n).toLowerCase())) n++
    out.set(a.id, mask(a.f, n))
  }
  return out
}
export function hintFor(kind: SecretKind, f: Record<string, string>): string {
  if (kind === 'card') return f.number && f.number.replace(/\D/g, '').length >= 4 ? `••••${f.number.replace(/\D/g, '').slice(-4)}` : ''
  if (kind === 'login') {
    if (f.username) return mask(f)
    try { return new URL(f.url ?? '').hostname } catch { return '' }
  }
  return ''
}
export const isTouchid = (s: VaultSecret): boolean => s.kind === 'card' || s.touchid

export const pub = ({ sealed: _s, createdAt: _c, updatedAt: _u, ...p }: VaultSecret): PublicSecret => p

export interface SecretInput {
  name?: string; kind?: SecretKind; value?: string; fields?: Record<string, string>; source?: 'local' | 'op'; ref?: string; provider?: string; tools?: string[]; sites?: string[]; note?: string
  useWithoutAsking?: boolean; touchid?: boolean; agents?: string[]
}

const list = (v: unknown, what: string, max = 100): string[] => {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || !x || x.length > 200)) throw new HttpError(400, `${what} must be a list of short strings`)
  return [...new Set(v.map((x: string) => x.trim().toLowerCase()).filter(Boolean))]
}

export const isSite = (s: string): boolean => /^(\*\.)?([a-z0-9-]+\.)*[a-z0-9-]+$/.test(s) && s.length <= 200
/** A hostname or `*.example.com`; anything else would silently never match. */
const site = (s: string): string => {
  if (!isSite(s)) throw new HttpError(400, `sites must be hostnames like api.example.com or *.example.com, not "${s}"`)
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
  const struct = FIELDS[kind]
  let sealed = existing?.sealed, hint = existing?.hint ?? '', fields = existing?.fields, source: 'local' | 'op' = existing?.source ?? 'local', ref = existing?.ref, provider = existing?.provider
  const given = input.fields ?? (kind === 'card' && input.value !== undefined ? { number: input.value } : undefined)
  if (input.source === 'op' || input.ref !== undefined) {
    if (struct) throw new HttpError(400, 'A 1Password link holds one value; use a password, API key or other secret')
    if (typeof input.ref !== 'string' || !input.ref.startsWith('op://') || input.ref.length > MAX_REF || /\s/.test(input.ref)) throw new HttpError(400, 'The 1Password reference must look like op://vault/item/field')
    if (input.provider !== undefined && input.provider !== '' && !SLUG.test(input.provider)) throw new HttpError(400, 'Unknown secret provider')
    sealed = ''; fields = undefined; source = 'op'; ref = input.ref; hint = '1Password'; provider = input.provider || undefined
  } else if (struct && given !== undefined) {
    const f: Record<string, string> = {}
    for (const [k, v] of Object.entries(given)) {
      if (!struct.includes(k)) throw new HttpError(400, `${kind} has no field "${k}"`)
      if (typeof v !== 'string') throw new HttpError(400, 'Field values must be text')
      if (v) f[k] = v
    }
    const json = JSON.stringify(f)
    if (!Object.keys(f).length) throw new HttpError(400, 'Value is required')
    if (Buffer.byteLength(json) > MAX_VALUE) throw new HttpError(400, 'Value is at most 4 KB')
    sealed = sealV(ctx, json); fields = Object.keys(f); source = 'local'; ref = undefined; provider = undefined; hint = hintFor(kind, f)
  } else if (input.value !== undefined) {
    if (struct) throw new HttpError(400, `Give a ${kind} as fields`)
    if (typeof input.value !== 'string' || !input.value) throw new HttpError(400, 'Value is required')
    if (Buffer.byteLength(input.value) > MAX_VALUE) throw new HttpError(400, 'Value is at most 4 KB')
    sealed = sealV(ctx, input.value); fields = undefined; source = 'local'; ref = undefined; provider = undefined; hint = hintOf(input.value)
  } else if (existing) {
    // Nothing new: the old value must still make sense as this kind.
    if (!struct && existing.fields) throw new HttpError(400, 'Value is required')
    if (struct && kind !== existing.kind && !(kind === 'card' && !existing.fields && existing.source === 'local')) throw new HttpError(400, 'Value is required')
  }
  if (sealed === undefined || (source === 'local' && !sealed)) throw new HttpError(400, 'Value is required')
  const touchid = kind === 'card' ? true : (input.touchid ?? existing?.touchid ?? false)
  const now = Date.now()
  return all.put({
    id: existing?.id ?? uid(), name, kind, sealed, ...(fields ? { fields } : {}), hint,
    tools: input.tools !== undefined ? list(input.tools, 'tools') : (existing?.tools ?? []),
    sites: input.sites !== undefined ? list(input.sites, 'sites').map(site) : (existing?.sites ?? []),

    note,
    useWithoutAsking: touchid ? false : (input.useWithoutAsking ?? existing?.useWithoutAsking ?? false),
    touchid,
    agents: input.agents !== undefined ? list(input.agents, 'agents') : (existing?.agents ?? []),
    source, ...(ref ? { ref } : {}), ...(provider ? { provider } : {}), createdAt: existing?.createdAt ?? now, updatedAt: now,
    ...(existing?.lastUsedAt ? { lastUsedAt: existing.lastUsedAt } : {}),
  })
}
