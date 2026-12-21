// What the Issues page, the routes and the Bot tools share: saved accounts and scopes, one list across every tracker, and one detail/edit path.
import crypto from 'node:crypto'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { rememberSecret } from '../../redact.js'
import { parseSecretRef } from '@boathouse/protocol'
import { open, seal } from '../../secrets.js'
import { derefSecret } from '../secrets/providers.js'
import { HttpError } from '../../util.js'
import { config as codeConfig } from '../claude-code/store.js'
import { detectForge, parseRemote, remoteOf } from '../claude-code/forge/index.js'
import { azure } from './azure.js'
import { forgejo } from './forgejo.js'
import { github, REPO } from './github.js'
import { gitlab } from './gitlab.js'
import { jiraTracker, SITE } from './jira.js'
import { gitcafeIssues, tanstackIssues } from './token.js'
import { linear, linearUrl } from './linear.js'
import { DEFAULT_CONFIG, IssueError, TRACKERS, type Account, type Conn, type IssueDetail, type IssueRef, type IssueSummary, type IssuesConfig, type ListQuery, type NewIssue, type Options, type Patch, type Scope, type Tracker, type TrackerKind } from './types.js'

/** The drivers. Tests swap one for a fake. */
export const impl: Record<TrackerKind, Tracker> = { github, gitlab, forgejo, azure, linear, jira: jiraTracker, gitcafe: gitcafeIssues, tanstack: tanstackIssues }
const KEY = 'issues.config'
const MAX_ACCOUNTS = 10, MAX_SCOPES = 50

export function getConfig(ctx: Ctx): IssuesConfig {
  try { const c = JSON.parse(kvGet(ctx.db, KEY) ?? '{}') as Partial<IssuesConfig>; return { accounts: c.accounts ?? [], scopes: c.scopes ?? [] } } catch { return { ...DEFAULT_CONFIG } }
}
const setConfig = (ctx: Ctx, c: IssuesConfig): void => kvSet(ctx.db, KEY, JSON.stringify(c))
/** What the desktop may see: never the sealed token. */
export const publicConfig = (ctx: Ctx): { accounts: Omit<Account, 'secret'>[]; scopes: Scope[] } => { const c = getConfig(ctx); return { accounts: c.accounts.map(({ secret: _s, ...a }) => a), scopes: c.scopes } }
/** The text a token field held: a token, or a secret reference (`{{secret:<provider>:op://...}}`, read from 1Password when used, never stored). */
const textOf = (ctx: Ctx, a: Account): string => open(ctx.cfg.dataRoot, a.secret)
/** References read by `warm` just before an operation (the drivers' connections are built synchronously). */
const refValues = new Map<string, { at: number; v: string }>()
export async function warm(ctx: Ctx): Promise<void> {
  for (const a of getConfig(ctx).accounts) {
    const t = textOf(ctx, a)
    if (!parseSecretRef(t)) continue
    const hit = refValues.get(a.id)
    if (hit && Date.now() - hit.at < 60_000) continue
    try { const v = await derefSecret(ctx, t); rememberSecret(v); refValues.set(a.id, { at: Date.now(), v }) } catch (e) { refValues.delete(a.id); throw new IssueError(`${a.label}: ${e instanceof Error ? e.message : 'could not read the reference'}`, 401) }
  }
}
const tokenOf = (ctx: Ctx, a: Account): string => {
  const t = textOf(ctx, a)
  if (!parseSecretRef(t)) { rememberSecret(t); return t }
  const v = refValues.get(a.id)?.v
  if (!v) throw new IssueError(`${a.label}: the 1Password reference was not read`, 401)
  return v
}

const SCOPE_OK: Record<TrackerKind, RegExp> = {
  github: REPO, forgejo: REPO, gitlab: /^[\w.-]+(\/[\w.-]+){1,8}$/, azure: /^[\w.-]{1,60}\/[\w][\w .-]{0,63}$/, linear: /^[A-Za-z0-9]{1,10}$/, gitcafe: REPO, tanstack: REPO, jira: /^[A-Z][A-Z0-9_]{1,19}$/,
}
const HOST_OK = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i

export async function addAccount(ctx: Ctx, i: { kind: 'linear' | 'jira'; label: string; site?: string; email?: string; token: string }): Promise<Omit<Account, 'secret'>> {
  const c = getConfig(ctx)
  if (c.accounts.length >= MAX_ACCOUNTS) throw new HttpError(409, `At most ${MAX_ACCOUNTS} accounts`)
  if (i.kind === 'jira' && (!i.site || !SITE.test(i.site) || !i.email)) throw new HttpError(400, 'Jira needs the site (yourteam.atlassian.net) and the account email')
  const a: Account = { id: `${i.kind}-${crypto.randomBytes(4).toString('hex')}`, kind: i.kind, label: i.label.trim().slice(0, 60) || (i.kind === 'jira' ? i.site! : 'Linear'), ...(i.kind === 'jira' ? { site: i.site!.toLowerCase(), email: i.email! } : {}), secret: seal(ctx.cfg.dataRoot, i.token) }
  rememberSecret(i.token)
  // Checked before it is kept: a wrong key is told now, not on the first list. A secret reference is read once for the check.
  let real = i.token
  if (parseSecretRef(i.token)) { try { real = await derefSecret(ctx, i.token); rememberSecret(real) } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'Could not read the reference') } }
  try { await impl[i.kind].viewer!({ scope: { id: 'check', tracker: i.kind, scope: '' }, account: a, token: real }) } catch (e) { throw new HttpError(e instanceof IssueError && e.status === 401 ? 401 : 400, e instanceof Error ? e.message : 'Could not sign in') }
  setConfig(ctx, { ...c, accounts: [...c.accounts, a] })
  const { secret: _s, ...pub } = a
  return pub
}
export function removeAccount(ctx: Ctx, id: string): void {
  const c = getConfig(ctx)
  setConfig(ctx, { accounts: c.accounts.filter((a) => a.id !== id), scopes: c.scopes.filter((s) => s.accountId !== id) })
}
export function addScope(ctx: Ctx, i: { tracker: TrackerKind; scope: string; host?: string; accountId?: string; title?: string }): Scope {
  const c = getConfig(ctx)
  if (!SCOPE_OK[i.tracker].test(i.scope)) throw new HttpError(400, `"${i.scope}" is not a valid ${i.tracker} scope`)
  if (i.host && !HOST_OK.test(i.host)) throw new HttpError(400, 'That host name is not valid')
  if ((i.tracker === 'linear' || i.tracker === 'jira') && !c.accounts.some((a) => a.id === i.accountId && a.kind === i.tracker)) throw new HttpError(400, `Choose a saved ${i.tracker} account`)
  const have = c.scopes.find((s) => s.tracker === i.tracker && s.scope.toLowerCase() === i.scope.toLowerCase() && s.accountId === i.accountId && s.host === i.host)
  if (have) return have
  if (c.scopes.length >= MAX_SCOPES) throw new HttpError(409, `At most ${MAX_SCOPES} places`)
  const s: Scope = { id: crypto.randomBytes(5).toString('hex'), tracker: i.tracker, scope: i.scope, ...(i.host ? { host: i.host } : {}), ...(i.accountId ? { accountId: i.accountId } : {}), ...(i.title ? { title: i.title.slice(0, 80) } : {}) }
  setConfig(ctx, { ...c, scopes: [...c.scopes, s] })
  return s
}
export const removeScope = (ctx: Ctx, id: string): void => { const c = getConfig(ctx); setConfig(ctx, { ...c, scopes: c.scopes.filter((s) => s.id !== id) }) }

/** The git hosts of the owner's coding projects, read once a minute: their issues show without any setup. */
let cache: { at: number; scopes: Scope[] } | undefined
export async function detectedScopes(ctx: Ctx): Promise<Scope[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.scopes
  const out = new Map<string, Scope>()
  for (const r of codeConfig(ctx).repos.slice(0, 40)) {
    if (r.vcs === 'none' || r.machineId?.startsWith('peer:')) continue
    const at = await remoteOf(r.path)
    if (!at) continue
    const kind = r.forge ?? detectForge(at)
    const p = at.path.replace(/^\/+/, '')
    let scope = p, tracker: TrackerKind
    if (kind === 'github') tracker = 'github'
    else if (kind === 'gitlab') tracker = 'gitlab'
    else if (kind === 'forgejo') tracker = 'forgejo'
    else if (kind === 'gitcafe') tracker = 'gitcafe'
    else if (kind === 'tanstack') { tracker = 'tanstack'; scope = scope.replace(/^@/, '') }
    else if (kind === 'azure') { const m = /^(?:v3\/)?([\w.-]+)\/([^/]+)\/_git\//.exec(p); if (!m) continue; tracker = 'azure'; scope = `${m[1]}/${decodeURIComponent(m[2]!)}` } else continue
    if (!SCOPE_OK[tracker].test(scope)) continue
    const host = at.host === 'github.com' || at.host === 'gitlab.com' || at.host === 'dev.azure.com' ? undefined : at.host
    out.set(`${tracker}:${scope.toLowerCase()}`, { id: `auto:${tracker}:${scope}`, tracker, scope, ...(host ? { host } : {}), title: r.label })
  }
  cache = { at: Date.now(), scopes: [...out.values()] }
  return cache.scopes
}
export const resetDetected = (): void => { cache = undefined }
export async function allScopes(ctx: Ctx): Promise<Scope[]> {
  const saved = getConfig(ctx).scopes
  const auto = (await detectedScopes(ctx).catch(() => [])).filter((a) => !saved.some((s) => s.tracker === a.tracker && s.scope.toLowerCase() === a.scope.toLowerCase()))
  return [...saved, ...auto]
}

function conn(ctx: Ctx, s: Scope): Conn {
  const a = s.accountId ? getConfig(ctx).accounts.find((x) => x.id === s.accountId) : undefined
  if ((s.tracker === 'linear' || s.tracker === 'jira') && !a) throw new IssueError(`No saved ${s.tracker} account for ${s.scope}`, 401)
  return { scope: s, ...(a ? { account: a, token: tokenOf(ctx, a) } : {}) }
}
/** The connection that serves a ref: the saved scope, else one made for the ref (a repository, a Linear issue opened by its address, a Jira site we hold an account for). */
export function connFor(ctx: Ctx, ref: IssueRef): Conn {
  const c = getConfig(ctx)
  const saved = c.scopes.find((s) => s.tracker === ref.tracker && s.scope.toLowerCase() === ref.scope.toLowerCase() && (!ref.accountId || s.accountId === ref.accountId) && (!ref.host || !s.host || s.host === ref.host))
  if (saved) return conn(ctx, saved)
  const mk = (accountId?: string): Scope => ({ id: 'adhoc', tracker: ref.tracker, scope: ref.scope, ...(ref.host && ref.host !== 'github.com' && ref.host !== 'gitlab.com' && ref.host !== 'dev.azure.com' ? { host: ref.host } : {}), ...(accountId ? { accountId } : {}) })
  if (ref.tracker === 'linear' || ref.tracker === 'jira') {
    const a = c.accounts.find((x) => x.kind === ref.tracker && (ref.accountId ? x.id === ref.accountId : ref.tracker === 'jira' && ref.host ? x.site === ref.host.toLowerCase() : true))
    if (!a) throw new HttpError(404, `No ${ref.tracker === 'jira' ? 'Jira' : 'Linear'} account is saved for that. Add one in Settings.`)
    return conn(ctx, mk(a.id))
  }
  if (!SCOPE_OK[ref.tracker].test(ref.scope)) throw new HttpError(400, `"${ref.scope}" is not a valid ${ref.tracker} scope`)
  return conn(ctx, mk())
}

export interface Entry extends IssueSummary { scopeTitle: string }
export interface ListIn extends ListQuery { tracker?: TrackerKind; scope?: string }
export async function list(ctx: Ctx, q: ListIn): Promise<{ entries: Entry[]; errors: { scope: string; tracker: TrackerKind; error: string }[] }> {
  await warm(ctx).catch(() => {}) // a reference that cannot be read fails its own account's rows, not the page
  const scopes = (await allScopes(ctx)).filter((s) => (!q.tracker || s.tracker === q.tracker) && (!q.scope || s.scope === q.scope))
  const entries: Entry[] = [], errors: { scope: string; tracker: TrackerKind; error: string }[] = []
  const want = q.q?.trim().toLowerCase()
  await Promise.all(scopes.map(async (s) => {
    try {
      const t = impl[s.tracker]
      if (q.involvement === 'mentioned' && !t.caps.mentions) return
      for (const i of await t.list(conn(ctx, s), q)) {
        if (q.state !== 'all' && i.state.category !== q.state) continue
        if (want && !`${i.title} ${i.displayKey}`.toLowerCase().includes(want)) continue
        if (q.label && !i.labels.some((l) => l.name.toLowerCase() === q.label!.toLowerCase())) continue
        if (q.assignee && !i.assignees.some((a) => a.login.toLowerCase() === q.assignee!.toLowerCase())) continue
        entries.push({ ...i, scopeTitle: s.title ?? s.scope })
      }
    } catch (e) { errors.push({ scope: s.scope, tracker: s.tracker, error: e instanceof Error ? e.message.slice(0, 240) : 'failed' }) }
  }))
  const by = q.sort === 'created' ? 'createdAt' : 'updatedAt'
  entries.sort((a, b) => b[by].localeCompare(a[by]))
  return { entries: entries.slice(0, 300), errors }
}
export const detail = async (ctx: Ctx, ref: IssueRef): Promise<IssueDetail> => { await warm(ctx); return impl[ref.tracker].detail(connFor(ctx, ref), ref.key) }
const writeOk = (t: Tracker, what: 'edit' | 'comment' | 'create'): void => { if (!t.caps[what]) throw new HttpError(400, `${what} is not available on this tracker`) }
export async function update(ctx: Ctx, ref: IssueRef, p: Patch): Promise<IssueDetail> {
  await warm(ctx)
  const t = impl[ref.tracker], c = connFor(ctx, ref)
  writeOk(t, 'edit')
  await t.update(c, ref.key, p)
  return t.detail(c, ref.key)
}
export async function comment(ctx: Ctx, ref: IssueRef, body: string, audience?: 'internal' | 'public'): Promise<IssueDetail> {
  await warm(ctx)
  const t = impl[ref.tracker], c = connFor(ctx, ref)
  writeOk(t, 'comment')
  await t.comment(c, ref.key, body, audience)
  return t.detail(c, ref.key)
}
export async function react(ctx: Ctx, ref: IssueRef, commentId: string | undefined, content: string, on: boolean): Promise<IssueDetail> {
  await warm(ctx)
  const t = impl[ref.tracker], c = connFor(ctx, ref)
  if (!t.react) throw new HttpError(400, 'This tracker has no reactions')
  await t.react(c, ref.key, commentId, content, on)
  return t.detail(c, ref.key)
}
export async function create(ctx: Ctx, tracker: TrackerKind, scope: string, accountId: string | undefined, n: NewIssue): Promise<IssueSummary> {
  await warm(ctx)
  const t = impl[tracker]
  writeOk(t, 'create')
  return t.create(connFor(ctx, { tracker, scope, ...(accountId ? { accountId } : {}), key: '' }), n)
}
export const options = async (ctx: Ctx, ref: Omit<IssueRef, 'key'>): Promise<Options> => { await warm(ctx); return impl[ref.tracker].options(connFor(ctx, { ...ref, key: '' })) }

/** An issue address pasted anywhere -> the ref it names, or undefined. */
export function refOfUrl(url: string): IssueRef | undefined {
  const l = linearUrl(url)
  if (l) return { tracker: 'linear', host: 'linear.app', scope: l.scope, key: l.key }
  let u: URL
  try { u = new URL(url) } catch { return undefined }
  if (u.protocol !== 'https:' || url.length > 400) return undefined
  const host = u.hostname.toLowerCase(), p = u.pathname.replace(/\/+$/, '')
  let m: RegExpExecArray | null
  if (SITE.test(host) && (m = /^\/browse\/([A-Z][A-Z0-9_]+)-(\d+)$/.exec(p))) return { tracker: 'jira', host, scope: m[1]!, key: `${m[1]}-${m[2]}` }
  if (host === 'dev.azure.com' && (m = /^\/([\w.-]+)\/([^/]+)\/_workitems\/edit\/(\d+)$/.exec(p))) return { tracker: 'azure', host, scope: `${m[1]}/${decodeURIComponent(m[2]!)}`, key: m[3]! }
  if ((m = /^\/((?:[\w.-]+\/)+[\w.-]+)\/-\/issues\/(\d+)$/.exec(p)) && detectForge(parseRemote(`https://${host}/x`)) === 'gitlab') return { tracker: 'gitlab', host, scope: m[1]!, key: m[2]! }
  if (host === 'source.tanstack.com' && (m = /^\/@?([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/.exec(p))) return { tracker: 'tanstack', host, scope: m[1]!, key: m[2]! }
  if ((host === 'git.cafe' || host === 'staging.git.cafe') && (m = /^\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/.exec(p))) return { tracker: 'gitcafe', host, scope: m[1]!, key: m[2]! }
  if ((m = /^\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)$/.exec(p))) { const k = detectForge({ host, path: '' }); return { tracker: k === 'forgejo' ? 'forgejo' : 'github', host, scope: m[1]!, key: m[2]! } }
}
export const isTracker = (v: unknown): v is TrackerKind => TRACKERS.includes(v as TrackerKind)
