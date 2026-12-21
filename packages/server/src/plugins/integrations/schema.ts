import net from 'node:net'
import { z } from 'zod'
import type { ClassTable } from '../mcp/classify.js'
import { isBlockedIp } from '../web/tools.js'

/**
 * The integrations catalog: one validated entry per hosted service (see audit-1219/design/integrations.md section 1).
 * The schema is strict on purpose: an unknown key is rejected, so a client secret, token or API key cannot ride along in the data file,
 * and a second pass rejects any string that looks like a credential. `loadCatalog` validates each entry on its own, so one typo in a
 * vendor entry drops that entry (with a logged reason) and keeps the rest.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,31}$/
const TOOL_NAME = /^(?!__proto__$)[A-Za-z0-9_.:-]{1,80}$/

/** Text rule only (no DNS at boot): https, no credentials, query, fragment or odd port, and a public DNS name or public IP literal. The connect step resolves the host again (assertPublicHost). */
export function publicHttpsReason(raw: string): string | undefined {
  let u: URL
  try { u = new URL(raw) } catch { return 'not a URL' }
  if (u.protocol !== 'https:') return 'must be https'
  if (u.username || u.password) return 'must not carry credentials'
  if (u.search || u.hash) return 'must not carry a query or fragment'
  if (u.port && u.port !== '443') return 'must use port 443'
  // One trailing dot is the same host (`foo.internal.`), so drop it before the checks; an empty label is never a public name.
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (net.isIP(host)) return isBlockedIp(host) ? 'is a private or local address' : undefined
  if (!host || host.split('.').some((l) => !l)) return 'must be a full DNS name'
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return 'is a local host name'
  if (!host.includes('.')) return 'must be a full DNS name'
  return undefined
}

const httpsUrl = z.string().max(200).superRefine((v, ctx) => {
  const why = publicHttpsReason(v)
  if (why) ctx.addIssue({ code: 'custom', message: `URL ${why}` })
})
const publicUrl = (what: string) => z.string().max(200).superRefine((v, ctx) => {
  let u: URL | undefined
  try { u = new URL(v) } catch { /* reported below */ }
  if (!u || u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) ctx.addIssue({ code: 'custom', message: `${what} must be a plain https URL` })
})

const Client = z.union([z.enum(['dcr', 'cimd', 'byo']), z.object({ public: z.string().regex(/^[A-Za-z0-9._~:-]{1,128}$/) }).strict()])
/** Bring-your-own-app data: the vendor's own "create app" page and the app manifest the owner pastes there (`{{redirect_urls}}` is the only placeholder). No secret ever rides in it. */
const Byo = z.object({ consoleUrl: publicUrl('consoleUrl'), manifest: z.record(z.string(), z.unknown()) }).strict().superRefine((b, ctx) => {
  const text = JSON.stringify(b.manifest)
  if (text.length > 6144) ctx.addIssue({ code: 'custom', message: 'the manifest is over 6 KB' })
  for (const m of text.matchAll(/\{\{([^}]*)\}\}/g)) if (m[1] !== 'redirect_urls') ctx.addIssue({ code: 'custom', message: `unknown placeholder {{${m[1]}}}` })
})
const Auth = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z.object({
    kind: z.literal('oauth'),
    client: Client,
    scopes: z.array(z.string().regex(/^[A-Za-z0-9_.:/-]{1,100}$/)).max(40).optional(),
    redirectPorts: z.array(z.number().int().min(1024).max(65535)).max(10).optional(),
    byo: Byo.optional(),
  }).strict(),
])

const Variant = z.object({ id: z.string().regex(SLUG), name: z.string().min(1).max(40), url: httpsUrl }).strict()
const Server = z.object({ url: httpsUrl, variants: z.array(Variant).max(6).optional() }).strict().superRefine((s, ctx) => {
  const host = new URL(s.url).host.toLowerCase()
  const ids = new Set<string>()
  for (const v of s.variants ?? []) {
    if (new URL(v.url).host.toLowerCase() !== host) ctx.addIssue({ code: 'custom', message: `variant ${v.id} names a host other than the entry's own` })
    if (ids.has(v.id)) ctx.addIssue({ code: 'custom', message: `duplicate variant id ${v.id}` })
    ids.add(v.id)
  }
})

/** `write` is the default and is not a class here; `post` is a send, `invite`, `share` and `pay` are deletes (INT-2's table takes only those two). */
export const RISKY_CLASSES = ['send', 'post', 'delete', 'invite', 'share', 'pay'] as const
const Tools = z.object({
  risky: z.record(z.string().regex(TOOL_NAME), z.enum(RISKY_CLASSES)).optional(),
  reads: z.array(z.string().regex(TOOL_NAME)).max(200).optional(),
  trustReadOnlyHints: z.boolean().default(false),
}).strict()

export const NEEDS = ['vendor-app', 'vendor-listing', 'tenant-admin', 'preview'] as const
export const CATEGORIES = ['work', 'dev', 'data', 'comms', 'design', 'other'] as const

const EntrySchema = z.object({
  id: z.string().regex(SLUG),
  name: z.string().min(1).max(40),
  description: z.string().min(1).max(160),
  category: z.enum(CATEGORIES),
  icon: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  homepage: publicUrl('homepage'),
  docs: publicUrl('docs').optional(),
  status: z.enum(['verified', 'unverified']),
  needs: z.enum(NEEDS).optional(),
  blocker: z.string().min(1).max(200).optional(),
  server: Server.optional(),
  auth: Auth.optional(),
  tools: Tools.optional(),
  /** A read-only tool that names the signed-in account (run once after sign-in, outside any turn). Must be one of `tools.reads`. */
  account: z.object({ tool: z.string().regex(TOOL_NAME) }).strict().optional(),
}).strict().superRefine((e, ctx) => {
  if (e.account && !e.tools?.reads?.includes(e.account.tool)) ctx.addIssue({ code: 'custom', message: '`account.tool` must be listed in `tools.reads`' })
  if (e.auth?.kind === 'oauth' && e.auth.client === 'byo' && e.server && !e.auth.byo) ctx.addIssue({ code: 'custom', message: 'a bring-your-own entry with a server needs `auth.byo`' })
  if (e.auth?.kind === 'oauth' && e.auth.byo && e.auth.client !== 'byo') ctx.addIssue({ code: 'custom', message: '`auth.byo` only goes with `client: byo`' })
  if (!e.needs && !(e.server && e.auth)) ctx.addIssue({ code: 'custom', message: 'an entry without `needs` must have `server` and `auth`' })
  if (e.needs && !e.blocker) ctx.addIssue({ code: 'custom', message: 'an entry with `needs` must say its blocker' })
  if (e.server && !e.auth) ctx.addIssue({ code: 'custom', message: '`server` needs `auth`' })
})

export type Entry = z.infer<typeof EntrySchema>
export type RiskyClass = (typeof RISKY_CLASSES)[number]

const SECRET_PREFIX = /(?:^|[^A-Za-z0-9])(?:sk[_-][A-Za-z0-9_-]{8,}|xox[abeoprs]-|xapp-|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_|AKIA[A-Z0-9]{8,}|AIza[A-Za-z0-9_-]{10,})/
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./
const BEARER = /\bBearer\s+\S/i
/** Why a string looks like a credential, else undefined. A long unbroken token needs lower case, upper case and digits (so a UUID or git sha passes). */
export function secretReason(s: string): string | undefined {
  if (SECRET_PREFIX.test(s)) return 'a known key prefix'
  if (JWT.test(s)) return 'a JWT'
  if (BEARER.test(s)) return 'a bearer token'
  for (const run of s.match(/[A-Za-z0-9_-]{32,}/g) ?? []) if (/[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run)) return 'a long mixed-case token'
  return undefined
}
function scanStrings(v: unknown, at: string): string | undefined {
  if (typeof v === 'string') { const r = secretReason(v); return r ? `${at} looks like a credential (${r})` : undefined }
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const r = scanStrings(v[i], `${at}[${i}]`); if (r) return r } return undefined }
  if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) { const r = scanStrings(x, `${at}.${k}`) ?? scanStrings(k, `${at} key`); if (r) return r } }
  return undefined
}

export interface Dropped { id?: string; reason: string }
/** Validates each entry on its own: a bad one is dropped with its reason, the rest load. A duplicate id keeps the first. `taken` are ids that may not be used (built-in plugins). */
export function loadCatalog(raw: unknown, o: { taken?: (id: string) => boolean; log?: (msg: string) => void } = {}): { entries: Entry[]; dropped: Dropped[] } {
  const entries: Entry[] = [], dropped: Dropped[] = [], seen = new Set<string>()
  const drop = (id: string | undefined, reason: string) => { dropped.push({ ...(id ? { id } : {}), reason }); o.log?.(`integrations catalog: dropped ${id ?? 'an entry'}: ${reason}`) }
  if (!Array.isArray(raw)) { drop(undefined, 'the catalog is not a list'); return { entries, dropped } }
  for (const r of raw) {
    const rid = r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string' ? (r as { id: string }).id.slice(0, 40) : undefined
    const p = EntrySchema.safeParse(r)
    if (!p.success) { drop(rid, p.error.issues.map((i) => `${i.path.join('.') || '(entry)'}: ${i.message}`).join('; ')); continue }
    const e = p.data
    const secret = scanStrings(e, e.id)
    if (secret) { drop(e.id, secret); continue }
    if (seen.has(e.id)) { drop(e.id, 'duplicate id'); continue }
    if (o.taken?.(e.id)) { drop(e.id, 'the id belongs to a built-in plugin'); continue }
    seen.add(e.id)
    entries.push(e)
  }
  return { entries, dropped }
}

/** The entry's tool classes as INT-2's table: post is a send; invite, share and pay are deletes. Unlisted tools are classed by verb and annotations. */
export function tableOf(e: Entry): ClassTable {
  const risky: Record<string, 'send' | 'delete'> = {}
  for (const [name, c] of Object.entries(e.tools?.risky ?? {})) risky[name] = c === 'send' || c === 'post' ? 'send' : 'delete'
  return { risky, reads: [...(e.tools?.reads ?? [])] }
}

/** One form of a server URL for comparing: lower-case host, default port and trailing slashes dropped. Not a URL gives its trimmed lower-case text. */
export function normUrl(raw: string): string {
  try {
    const u = new URL(raw.trim())
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase().replace(/\/+$/, '')
  } catch { return raw.trim().toLowerCase().replace(/\/+$/, '') }
}

/** Every URL an entry may be connected at: its server URL and each variant's. */
export const urlsOf = (e: Entry): string[] => (e.server ? [e.server.url, ...(e.server.variants ?? []).map((v) => v.url)] : [])
