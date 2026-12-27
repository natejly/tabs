import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import type { Ctx } from '../../ctx.js'
import { offline } from '../../offline.js'
import { open, seal } from '../../secrets.js'
import { rememberSecret } from '../../redact.js'
import { HttpError } from '../../util.js'
import { parseSecretRef } from '@boathouse/protocol'
import { derefSecret } from '../secrets/providers.js'
import { liveToken, needsOwner, type McpOAuth } from '../mcp/oauth.js'
import { gatewayOn, gatewayWire } from './gateway.js'
import { liftArgs, liftUrl } from './lift.js'

/** MCP servers the owner hands to coding sessions (Claude Code and Codex), next to Tabs's own `boathouse` server. Kept apart from the Bot servers in plugins/mcp: these run inside the agent's own process. */
export const NAME_RE = /^[a-z][a-z0-9_-]{0,47}$/
export const RESERVED = new Set(['boathouse', 'tabs'])
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const HEADER_NAME = /^[A-Za-z0-9-]{1,100}$/

/** One env variable or header. A secret value is sealed (secrets.ts) and never sent back to the page. */
export interface Val { value: string; secret?: true }
export interface CodeMcp {
  /** `cm-<name>`: the prefix tells plugins/mcp/oauth.ts which store holds the sign-in. */
  id: string
  name: string
  type: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, Val>
  url?: string
  headers?: Record<string, Val>
  /** Secrets found in `args` or `url` (`--token abc`, `?key=abc`): sealed here, and the text keeps `${TABS_SECRET_n}`. Never sent to the page. */
  secrets?: Record<string, Val>
  /** A user-registered OAuth client (servers such as Google's that do not register clients themselves). */
  clientId?: string
  clientSecret?: string
  oauth?: McpOAuth
  /** Owner's per-server switch. */
  enabled: boolean
  /** Repo ids the server applies to; empty = every project. */
  projects: string[]
  /** Hash of what the owner approved (see `signature`): any change to what runs needs a new approval. */
  approvedSig?: string
  approvedAt?: number
  /** Agent config it was imported from (display only). */
  from?: string
  /** Last "Check again" found the server wants a sign-in Tabs does not hold yet. */
  signInNeeded?: boolean
  checkedAt?: number
  /** The owner turned off the session note about this server's sign-in. */
  muted?: true
  at: number
}
export const store = (ctx: Ctx) => ctx.store<CodeMcp>('code_mcp_servers')
/** Per-thread switches: server id -> on/off, for one coding session. Absent = follow the server's own setting. */
export interface ThreadSwitch { id: string; servers: Record<string, boolean>; /** Skill name -> false hides it from the session. */ skills?: Record<string, boolean> }
/** The owner's own agent servers (found in ~/.claude.json) that sessions leave out: kept as switches under this id. */
export const AGENTS_ID = '*agents'
export const agentOff = (ctx: Ctx): Set<string> => new Set(Object.entries(threads(ctx).get(AGENTS_ID)?.servers ?? {}).filter(([, on]) => !on).map(([n]) => n))
export const threads = (ctx: Ctx) => ctx.store<ThreadSwitch>('code_mcp_threads')

const text = (v: unknown, max: number, what: string): string => {
  if (typeof v !== 'string' || v.length > max || /[\0\r\n]/.test(v)) throw new HttpError(400, `${what} is not valid`)
  return v
}
const vals = (ctx: Ctx, v: unknown, old: Record<string, Val> | undefined, names: RegExp, what: string): Record<string, Val> => {
  if (v === undefined) return old ?? {}
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length > 50) throw new HttpError(400, `${what} must be name/value pairs (at most 50)`)
  const out: Record<string, Val> = {}
  for (const [k, raw] of Object.entries(v)) {
    if (!names.test(k)) throw new HttpError(400, `"${k}" is not a valid ${what} name`)
    const o = (raw && typeof raw === 'object' ? raw : { value: raw }) as { value?: unknown; secret?: unknown }
    if (o.value == null) { if (old?.[k]) out[k] = old[k]!; continue } // null keeps the stored value (the form never shows a secret)
    const value = text(o.value, 8000, `The value of ${k}`)
    out[k] = o.secret === true && value !== '' ? { value: seal(ctx.cfg.dataRoot, value), secret: true } : { value }
  }
  return out
}

const SEALED_REF = /\$\{(TABS_SECRET_\d+)\}/g
/** A secret typed into an argument or the URL moves to `secrets` (sealed); what stays in the text is a reference, so the page, the cards and the approval never carry it. Secrets the text still names are kept from `old`. */
function lifted(ctx: Ctx, r: CodeMcp, old?: CodeMcp): CodeMcp {
  const secrets: Record<string, Val> = {}
  let n = 0
  const keep = (t: string): void => { for (const m of t.matchAll(SEALED_REF)) if (old?.secrets?.[m[1]!]) secrets[m[1]!] = old.secrets[m[1]!]! }
  for (const t of [...(r.args ?? []), r.url ?? '']) keep(t)
  const put = (v: string): string => { let k: string; do k = `TABS_SECRET_${++n}`; while (secrets[k]); secrets[k] = { value: seal(ctx.cfg.dataRoot, v), secret: true }; return `\${${k}}` }
  const out = { ...r, ...(r.args ? { args: liftArgs(r.args, put) } : {}), ...(r.url ? { url: liftUrl(r.url, put) } : {}) }
  return Object.keys(secrets).length ? { ...out, secrets } : out
}

/** Validate the owner's form into a record. `old` supplies what the form leaves out on an edit. */
export function parse(ctx: Ctx, b: Record<string, unknown>, old?: CodeMcp): CodeMcp {
  const name = typeof b.name === 'string' ? b.name.trim() : old?.name ?? ''
  if (!NAME_RE.test(name)) throw new HttpError(400, 'Name the server in lowercase letters, digits, - or _ (at most 48, starting with a letter)')
  if (RESERVED.has(name)) throw new HttpError(400, `"${name}" is reserved for Tabs`)
  const type = (b.type ?? old?.type) as string
  if (type !== 'stdio' && type !== 'http') throw new HttpError(400, 'Choose a command or a URL')
  const id = old?.id ?? `cm-${name}`
  if (!old && store(ctx).get(id)) throw new HttpError(409, `A server called "${name}" already exists`)
  const projects = Array.isArray(b.projects) ? b.projects.filter((p): p is string => typeof p === 'string').slice(0, 200) : old?.projects ?? []
  const base = { id, name, type, enabled: typeof b.enabled === 'boolean' ? b.enabled : old?.enabled ?? false, projects, at: old?.at ?? Date.now(), ...(old?.from || typeof b.from === 'string' ? { from: String(b.from ?? old?.from).slice(0, 60) } : {}) } as CodeMcp
  if (type === 'stdio') {
    const command = text(b.command ?? old?.command ?? '', 500, 'The command').trim()
    if (!command) throw new HttpError(400, 'Enter the command to run')
    const args = b.args === undefined ? old?.args ?? [] : b.args
    if (!Array.isArray(args) || args.length > 100) throw new HttpError(400, 'Arguments must be a list (at most 100)')
    return fresh(old, lifted(ctx, { ...base, command, args: args.map((a) => text(a, 4000, 'An argument')), env: vals(ctx, b.env, old?.env, ENV_NAME, 'variable') }, old))
  }
  const url = text(b.url ?? old?.url ?? '', 2000, 'The URL').trim()
  if (!/^(https?:\/\/|\$\{)/.test(url)) throw new HttpError(400, 'The URL must start with https:// (or http:// for a local server)')
  const clientSecret = typeof b.clientSecret === 'string' && b.clientSecret ? seal(ctx.cfg.dataRoot, text(b.clientSecret, 2000, 'The client secret')) : old?.clientSecret
  const clientId = 'clientId' in b ? (typeof b.clientId === 'string' && b.clientId.trim() ? text(b.clientId.trim(), 500, 'The client ID') : undefined) : old?.clientId
  return fresh(old, lifted(ctx, { ...base, url, headers: vals(ctx, b.headers, old?.headers, HEADER_NAME, 'header'), ...(clientId ? { clientId } : {}), ...(clientSecret && clientId ? { clientSecret } : {}), ...(old?.oauth ? { oauth: old.oauth } : {}) }, old))
}
/** An edit keeps the owner's approval only while what runs is unchanged. */
const fresh = (old: CodeMcp | undefined, next: CodeMcp): CodeMcp => {
  const keep = old?.approvedSig && old.approvedSig === signature(next)
  return { ...next, ...(keep ? { approvedSig: old.approvedSig, approvedAt: old.approvedAt } : {}) }
}

/** What the owner approves: the program or URL and the shape of its settings. Secret values and headers' secret text are left out, so rotating a key is not a new approval. */
export function signature(r: CodeMcp): string {
  const shape = (m?: Record<string, Val>) => Object.entries(m ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, v.secret ? null : v.value])
  return createHash('sha256').update(JSON.stringify(r.type === 'stdio' ? ['stdio', r.command, r.args, shape(r.env)] : ['http', r.url, shape(r.headers), r.clientId ?? null])).digest('hex')
}
export const approved = (r: CodeMcp): boolean => !!r.approvedSig && r.approvedSig === signature(r)

/** What the page may see: no secret value, no token. */
export function view(r: CodeMcp) {
  const show = (m?: Record<string, Val>) => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, v.secret ? { value: '', secret: true, valueRedacted: true } : { value: v.value }]))
  return {
    id: r.id, name: r.name, type: r.type, enabled: r.enabled, projects: r.projects, approved: approved(r), ...(r.approvedAt ? { approvedAt: r.approvedAt } : {}), ...(r.from ? { from: r.from } : {}),
    ...(r.type === 'stdio' ? { command: r.command, args: r.args ?? [], env: show(r.env) } : { url: r.url, headers: show(r.headers), ...(r.clientId ? { clientId: r.clientId, hasClientSecret: !!r.clientSecret } : {}) }),
    ...(r.oauth ? { signIn: signIn(r) } : r.signInNeeded ? { signIn: { state: 'needs-signin' as const, since: 0 } } : {}), ...(r.muted ? { muted: true } : {}),
  }
}
export function signIn(r: CodeMcp): { state: 'signed-in' | 'needs-signin' | 'needs-scope'; since: number; scope?: string } {
  const o = r.oauth!
  return { state: o.needs === 'signin' ? 'needs-signin' : o.needs === 'scope' ? 'needs-scope' : 'signed-in', since: o.signedInAt, ...(o.scope ? { scope: o.scope } : {}) }
}

// ---- ${VAR} references ----
/** `${NAME}`, `${NAME:-default}` as in Claude Code's .mcp.json, and `${env:NAME}` as in Cursor's. */
export const REFERENCE = /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g
/** Test seam. The login shell's environment is read once a minute: `-l` so a variable set in the shell profile is seen as it would be in a terminal. */
export const envSource = {
  login: (): Promise<Record<string, string>> => new Promise((ok) => {
    if (process.platform === 'win32' || offline()) return ok({}) // a sealed server never runs the owner's shell
    execFile(process.env.SHELL || '/bin/sh', ['-lc', 'env -0'], { timeout: 4000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, TERM: 'dumb' } }, (e, out) => ok(e ? {} : Object.fromEntries(String(out).split('\0').flatMap((l) => { const i = l.indexOf('='); return i > 0 ? [[l.slice(0, i), l.slice(i + 1)] as [string, string]] : [] }))))
  }),
}
let cached: { at: number; env: Record<string, string> } | undefined
/** Reads the login shell's environment (at boot and when the settings page opens). */
export async function warmEnv(): Promise<void> { if (!cached || Date.now() - cached.at > 60_000) cached = { at: Date.now(), env: await envSource.login() } }
/** Sync, for a session start: the process environment, then the login shell's as last read. A stale read starts the next one. */
export function lookupEnv(): (n: string) => string | undefined {
  if (!cached || Date.now() - cached.at > 60_000) void warmEnv().catch(() => {})
  const login = cached?.env ?? {}
  return (n) => process.env[n] ?? login[n]
}
export const forgetEnv = (): void => { cached = undefined }
/** The names a value refers to. */
export const refNames = (s: string): string[] => [...s.matchAll(REFERENCE)].map((m) => m[1]!)
/** Replace each reference. A name with no value and no default is reported in `unset`: the caller leaves the server out. */
export function expand(s: string, get: (n: string) => string | undefined, unset: Set<string>): string {
  return s.replace(REFERENCE, (_m, n: string, dflt: string | undefined) => {
    const v = get(n)
    if (dflt !== undefined) return v === undefined || v === '' ? dflt : v // as in a shell, a default also stands in for an empty variable
    if (v === undefined) unset.add(n)
    return v ?? ''
  })
}

// ---- what a session gets ----
export type Wire = { type: 'stdio'; command: string; args: string[]; env: Record<string, string> } | { type: 'http'; url: string; headers: Record<string, string> }
const plain = (ctx: Ctx, v: Val): string => (v.secret ? open(ctx.cfg.dataRoot, v.value) : v.value)

// Secret-provider references (P117) in an env variable or header: read just before a session starts (warmCodeMcpRefs), kept in memory for 30 s and never written down.
const refs = new Map<string, { v?: string; exp: number }>()
const REF_KEEP_MS = 30_000
const refTexts = (ctx: Ctx): string[] => store(ctx).list().flatMap((r) => [...Object.values(r.env ?? {}), ...Object.values(r.headers ?? {})]).map((v) => plain(ctx, v)).filter((t) => !!parseSecretRef(t))
/** True while a session start would find a reference unread: the runner then reads them first and starts again. */
export const codeMcpRefsCold = (ctx: Ctx): boolean => shareOn(ctx) && refTexts(ctx).some((t) => !((refs.get(t)?.exp ?? 0) > Date.now()))
/** Read every reference now. One that cannot be read leaves its server out of the session (it is remembered as unread for the 30 s too). */
export async function warmCodeMcpRefs(ctx: Ctx): Promise<void> {
  for (const t of new Set(refTexts(ctx))) {
    if ((refs.get(t)?.exp ?? 0) > Date.now()) continue
    try { const v = await derefSecret(ctx, t); rememberSecret(v); refs.set(t, { v, exp: Date.now() + REF_KEEP_MS }) } catch { refs.set(t, { exp: Date.now() + REF_KEEP_MS }) }
  }
}
export const shareOn = (ctx: Ctx): boolean => ctx.settings.pluginSetting('code-mcp', 'share') === true

/** `get` that answers the server's own sealed secrets (`${TABS_SECRET_n}`) first. */
export const ownRefs = (ctx: Ctx, r: CodeMcp, get: (n: string) => string | undefined) => (n: string): string | undefined => {
  const v = r.secrets?.[n]
  if (!v) return get(n)
  const x = plain(ctx, v)
  rememberSecret(x)
  return x
}

/** One server as the agent's config shape, references filled. Undefined with `why` when it cannot start (an unset variable, a sign-in that waits for the owner). */
export function wireOf(ctx: Ctx, r: CodeMcp, get: (n: string) => string | undefined, sid?: string): { wire?: Wire; why?: string } {
  const unset = new Set<string>()
  const ex = (s: string) => expand(s, ownRefs(ctx, r, get), unset)
  const unread = new Set<string>()
  const map = (m?: Record<string, Val>) => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => {
    let t = plain(ctx, v)
    if (parseSecretRef(t)) { const hit = refs.get(t); if (hit?.v === undefined || hit.exp < Date.now()) { unread.add(k); return [k, ''] } t = hit.v }
    const x = ex(t); if (v.secret) rememberSecret(x); return [k, x]
  }))
  let wire: Wire
  if (r.type === 'stdio') wire = { type: 'stdio', command: ex(r.command!), args: (r.args ?? []).map(ex), env: map(r.env) }
  else {
    const gw = sid !== undefined && gatewayOn(ctx) // Labs: the agent gets a loopback gateway URL, not the upstream URL and its secrets (gateway.ts)
    const headers = map(r.headers)
    if (!r.oauth && r.signInNeeded) return { why: r.muted ? undefined : `${r.name} wants a sign-in first (Settings > Connections)` }
    if (r.oauth) {
      const why = needsOwner(r as never)
      if (why) return { why: r.muted ? undefined : `${r.name} needs you to sign in again (Settings > Connections)` }
      const tok = gw ? undefined : liveToken(ctx, r.id) // through the gateway the token is fetched (and refreshed) per request, never put in the config
      if (!gw && !tok) return { why: r.muted ? undefined : `${r.name} was left out: its sign-in is being refreshed. Send a message to start it again` } // the 30 s background refresh runs ahead of expiry, so this is rare
      if (tok) headers.Authorization = `Bearer ${tok}`
    }
    const url = ex(r.url!)
    wire = gw ? gatewayWire(ctx, r.name, sid!) : { type: 'http', url, headers }
  }
  if (unread.size) return { why: `${r.name} was left out: could not read the secret reference for ${[...unread].join(', ')}` }
  if (unset.size) return { why: `${r.name} was left out: ${[...unset].map((n) => '$' + n).join(', ')} ${unset.size === 1 ? 'is' : 'are'} not set` }
  return { wire }
}

/** The servers a coding session gets: nothing unless the owner turned sharing on; only approved, switched-on servers for this project; a per-thread switch overrides the server's own. */
export function sessionServers(ctx: Ctx, s: { id: string; repoId?: string; /** False for a session a Bot started or one that read outside content: it gets only the servers the owner switched on for this session by hand. */ trusted?: boolean }): { servers: Record<string, Wire>; notes: string[] } {
  const out: Record<string, Wire> = {}
  const notes: string[] = []
  if (!shareOn(ctx)) return { servers: out, notes }
  const sw = threads(ctx).get(s.id)?.servers ?? {}
  const get = lookupEnv()
  for (const r of store(ctx).list()) {
    const own = r.enabled && (!r.projects.length || (!!s.repoId && r.projects.includes(s.repoId)))
    const on = s.trusted === false ? sw[r.id] === true : sw[r.id] ?? own
    if (!on) { if (s.trusted === false && own && sw[r.id] === undefined && approved(r)) notes.push(`${r.name} was left out: this session was not started by you or has read outside content. Turn it on for this session in its Tools menu to give it the server.`); continue }
    if (!approved(r)) { notes.push(`${r.name} was left out: approve it in Settings > Connections first`); continue }
    const w = wireOf(ctx, r, get, s.id)
    if (w.wire) out[r.name] = w.wire
    else if (w.why) notes.push(w.why)
  }
  return { servers: out, notes }
}

/** What runner.spawn adds: the servers (the session notes say what was left out) and the skill rules of this thread's switches. */
export function forSession(ctx: Ctx, s: { id: string; repoId?: string; trusted?: boolean }, say: (t: string) => void): { servers: Record<string, Wire>; deny: string[] } {
  const r = sessionServers(ctx, s)
  for (const n of r.notes) say(n)
  return { servers: r.servers, deny: Object.entries(threads(ctx).get(s.id)?.skills ?? {}).filter(([, on]) => !on).map(([n]) => `Skill(${n})`) }
}
