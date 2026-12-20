import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { errText } from '../../api'
import { ago } from '../../lib/openBox'
import { askConfirm, Banner, Button, Field, Select, Skeleton } from '../../ui'
import { Combobox } from '../../ui/index'
import { useCodeConfig } from '../coding/hooks'
import { codeApi } from './api'
import { t, localeTag } from '../../../../shared/i18n'

// Claude Code's own management (claude mcp, plugin, agents, doctor, auth), which the server runs for the owner.
// The CLI's JSON is its own and changes between versions, so every reader below is defensive and pure (tested without the network).

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined)
/** The first non-blank string. */
const text = (...vs: unknown[]): string | undefined => {
  for (const v of vs) if (typeof v === 'string' && v.trim()) return v.trim()
  return undefined
}
const numberOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
/** Rows carry only the fields the CLI gave. */
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** Items of a CLI answer: an array, the array or map under `key`, or an object's entries (the key then names the item). */
function items(raw: unknown, key: string, unwrap = true): [string | undefined, unknown][] {
  if (Array.isArray(raw)) return raw.map((x) => [undefined, x])
  const o = obj(raw)
  if (!o) return []
  if (unwrap && (Array.isArray(o[key]) || obj(o[key]))) return items(o[key], key, false)
  return Object.entries(o)
}

export type Tone = '' | 'ok' | 'warn' | 'bad' | 'info'
const toneOf = (words: Record<string, [string, Tone]>, s: string): [string, Tone] => words[s.toLowerCase()] ?? [cap(s), '']
const hostOf = (url: string): string => { try { return new URL(url).host } catch { return url } }
/** Only a web link becomes a button. */
export const safeLink = (url?: string): string | undefined => (url && /^https?:\/\/\S+$/i.test(url) ? url : undefined)

// ---- MCP servers

export const MCP_SCOPES = ['user', 'project', 'local'] as const
export type McpScope = (typeof MCP_SCOPES)[number]
const SCOPE_OPTIONS = [{ value: 'user', get label() { return t('User: every folder') } }, { value: 'project', get label() { return t('Project: shared in the folder\'s .mcp.json') } }, { value: 'local', get label() { return t('Local: this folder, only you') } }]
const REMOVE_SCOPES = [{ value: '', get label() { return t('Any scope') } }, ...MCP_SCOPES.map((value) => ({ value, label: cap(value) }))]
const MCP_WORDS: Record<string, [string, Tone]> = { connected: ['Connected', 'ok'], failed: ['Failed', 'bad'], 'needs-auth': ['Needs sign-in', 'warn'], pending: ['Starting', 'info'], disabled: ['Off', ''] }

export interface McpRow { name: string; status: string; label: string; tone: Tone; scope?: string; detail?: string }
/** A row per server Claude Code reports: its status in words with a badge tone, its scope, and its error or tool count. */
export function mcpRows(servers: unknown): McpRow[] {
  return items(servers, 'servers').flatMap(([k, x]) => {
    const o = obj(x), name = text(o?.name, k)
    if (!o || !name) return []
    const status = text(o.status) ?? 'unknown', [label, tone] = toneOf(MCP_WORDS, status), tools = numberOf(o.tools)
    return [defined({ name, status, label, tone, scope: text(o.scope), detail: text(o.error) ?? (tools === undefined ? undefined : `${tools} tool${tools === 1 ? '' : 's'}`) })]
  })
}
/** Where a row's Remove starts: the server's own scope when `claude mcp remove` takes it, else any (the CLI finds it). */
export const removeScope = (scope?: string): string => (scope && (MCP_SCOPES as readonly string[]).includes(scope) ? scope : '')
/** The server's name rule, and no leading "-" (the name is a CLI argument). */
export const mcpNameError = (name: string): string | null => {
  const n = name.trim()
  if (!n) return 'Give the server a name.'
  return /^[\w.@:][\w.@:-]{0,99}$/.test(n) ? null : 'Use letters, digits and . _ @ : - only, not starting with "-" (up to 100).'
}
const strList = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === 'string')
const strMap = (v: unknown): boolean => !!obj(v) && Object.values(obj(v)!).every((x) => typeof x === 'string')
export type McpConfigCheck = { ok: true; config: Obj; name?: string } | { ok: false; error: string }
/** The Add form's JSON: one server's config, with a `command` (local) or a `url` (remote). A pasted `{"mcpServers": {...}}` holding one server is unwrapped and its name kept. */
export function checkMcpConfig(json: string): McpConfigCheck {
  if (!json.trim()) return { ok: false, error: 'Paste the server\'s config.' }
  let v: unknown
  try { v = JSON.parse(json) } catch (e) { return { ok: false, error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` } }
  let o = obj(v), name: string | undefined
  const wrapped = obj(o?.mcpServers)
  if (wrapped) {
    const all = Object.entries(wrapped)
    if (all.length !== 1) return { ok: false, error: 'Paste one server, not a whole mcpServers block.' }
    name = all[0]![0]
    o = obj(all[0]![1])
  }
  if (!o) return { ok: false, error: 'The config must be a JSON object, like {"command": "npx", "args": ["-y", "some-server"]}.' }
  if (typeof o.command !== 'string' && typeof o.url !== 'string') return { ok: false, error: 'The config needs a "command" (a local server) or a "url" (a remote one).' }
  if ('args' in o && !strList(o.args)) return { ok: false, error: '"args" must be a list of strings.' }
  for (const k of ['env', 'headers']) if (k in o && !strMap(o[k])) return { ok: false, error: `"${k}" must map names to strings.` }
  return { ok: true, config: o, ...(name ? { name } : {}) }
}

// ---- Plugins and marketplaces

export interface PluginRow { id: string; name: string; marketplace?: string; version?: string; scope?: string; enabled: boolean | null }
/** `claude plugin list --json`: today a list of { id: "name@marketplace", version, scope, enabled }; a map by id or a { plugins } wrapper reads too. */
export function readPlugins(raw: unknown): PluginRow[] {
  return items(raw, 'plugins').flatMap(([k, x]) => {
    const o = obj(x), named = text(o?.name), mkt = text(o?.marketplace)
    const id = text(o?.id, o?.plugin) ?? (named && mkt ? `${named}@${mkt}` : named) ?? text(x, k)
    if (!id) return []
    const at = id.lastIndexOf('@'), version = text(o?.version)
    const enabled = typeof o?.enabled === 'boolean' ? o.enabled : typeof o?.disabled === 'boolean' ? !o.disabled : typeof x === 'boolean' ? x : null
    return [defined({ id, name: named ?? (at > 0 ? id.slice(0, at) : id), marketplace: mkt ?? (at > 0 ? id.slice(at + 1) : undefined), version: version === 'unknown' ? undefined : version, scope: text(o?.scope), enabled })]
  })
}
/** The scope a plugin action names: the row's when the CLI takes it (`synced` and the like are left to its auto-detect). */
export const pluginScope = (scope?: string): McpScope | undefined => (MCP_SCOPES as readonly string[]).includes(scope ?? '') ? (scope as McpScope) : undefined

export interface MarketRow { name: string; source?: string }
/** `claude plugin marketplace list --json`: today a list of { name, source: "github", repo }; a map by name with a nested source reads too. */
export function readMarketplaces(raw: unknown): MarketRow[] {
  return items(raw, 'marketplaces').flatMap(([k, x]) => {
    const o = obj(x), s = obj(o?.source), name = text(o?.name, x, k)
    return name ? [defined({ name, source: text(o?.repo, o?.url, o?.path, s?.repo, s?.url, s?.path, o?.source, s?.source) })] : []
  })
}
/** A plugin id or a marketplace source goes to the CLI as one argument. */
export const argError = (v: string, what: string): string | null => (!v.trim() ? `Type ${what}.` : /\s/.test(v.trim()) || v.trim().startsWith('-') ? 'No spaces, and not starting with "-".' : null)

// ---- Background sessions

export interface AgentRow { id: string; name?: string; cwd?: string; status?: string; kind?: string; pid?: number; startedAt?: number }
export type AgentAction = 'logs' | 'stop' | 'respawn' | 'rm'
const AGENT_WORDS: Record<string, [string, Tone]> = { busy: ['Working', 'info'], running: ['Working', 'info'], waiting: ['Waiting for you', 'warn'], idle: ['Idle', ''], completed: ['Finished', ''], done: ['Finished', ''], stopped: ['Stopped', ''], exited: ['Exited', ''], failed: ['Failed', 'bad'], error: ['Failed', 'bad'] }
/** `claude agents --json --all`: today { sessionId, name, cwd, status, kind, pid, startedAt (ms) }; older builds said id and state. */
export function readAgents(raw: unknown): AgentRow[] {
  return items(raw, 'agents').flatMap(([k, x]) => {
    const o = obj(x)
    const id = text(o?.sessionId, o?.id, k, o?.name)
    if (!o || !id) return []
    const t = typeof o.startedAt === 'string' ? Date.parse(o.startedAt) : numberOf(o.startedAt) ?? NaN
    return [defined({ id, name: text(o.name, o.title), cwd: text(o.cwd, o.dir), status: text(o.status, o.state), kind: text(o.kind), pid: numberOf(o.pid), startedAt: Number.isFinite(t) ? (t < 1e12 ? t * 1000 : t) : undefined })]
  })
}

// ---- Sign-in

export interface AuthInfo { loggedIn: boolean | null; email?: string; org?: string; plan?: string; method?: string; provider?: string; expires?: string }
/** `claude auth status --json`: loggedIn, email, orgName, subscriptionType or planTier, authMethod, apiProvider, loginExpiresAt (older names read too). */
export function readAuth(raw: unknown): AuthInfo {
  const o = obj(raw) ?? {}, a = obj(o.account) ?? obj(o.oauthAccount) ?? {}
  const loggedIn = [o.loggedIn, o.logged_in, o.authenticated].find((v): v is boolean => typeof v === 'boolean') ?? null
  return defined({
    loggedIn, email: text(o.email, o.emailAddress, a.email, a.emailAddress), org: text(o.orgName, o.organizationName, a.organizationName, a.orgName),
    plan: text(o.planTier, o.subscriptionType, a.subscriptionType), method: text(o.authMethod), provider: text(o.apiProvider), expires: text(o.loginExpiresAt, o.expiresAt),
  })
}
/** The Sign-in section's label and value pairs, only for what the CLI said. */
export function authFacts(a: AuthInfo): [string, string][] {
  const when = a.expires ? new Date(a.expires) : null
  return ([
    ['Account', a.email], ['Organization', a.org], ['Plan', a.plan && cap(a.plan.replace(/[_-]+/g, ' '))], ['Signed in with', a.method],
    ['API provider', a.provider && a.provider !== 'firstParty' ? a.provider : undefined], ['Login expires', when && !Number.isNaN(when.getTime()) ? when.toLocaleString(localeTag()) : a.expires],
  ] as [string, string | undefined][]).filter((f): f is [string, string] => !!f[1])
}

// ---- Shared pieces

/** What the CLI printed for the last action, with its sign-in link as a button when it gave one. */
export interface CliResult { title: string; text?: string; url?: string; /** A sign-in still running on the server: followed to its end. */ jobId?: string }
export function CliOutput({ r }: { r: CliResult | null }) {
  if (!r) return null
  const url = safeLink(r.url)
  return (
    <div className="stack gap-2" role="group" aria-label={r.title}>
      <span className="hint">{r.title}</span>
      {url && <div className="row gap wrap"><Button size="sm" variant="primary" onClick={() => { window.open(url, '_blank', 'noopener,noreferrer') }}>{t('Open sign-in page')}</Button><span className="hint mono truncate">{hostOf(url)}</span></div>}
      {r.jobId ? <JobFollow id={r.jobId} initial={r.text} /> : r.text && <pre className="code-out">{r.text}</pre>}
    </div>
  )
}

/** Follows a sign-in to its end (setup-token prints the long-lived token there) and lets the owner type a code into it when it asks for one. */
export function JobFollow({ id, initial }: { id: string; initial?: string }) {
  const [st, setSt] = useState<{ out: string; done: boolean; code?: number }>({ out: initial ?? '', done: false })
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (st.done) return
    let dead = false
    const t = setInterval(() => void codeApi.cli.job(id).then((j) => { if (!dead) setSt(j) }).catch((e) => { if (!dead) { setErr(errText(e)); setSt((x) => ({ ...x, done: true })) } }), 2000)
    return () => { dead = true; clearInterval(t) }
  }, [id, st.done])
  return (
    <div className="stack gap-2">
      {st.out && <pre className="code-out">{st.out}</pre>}
      {!st.done && <div className="row gap"><input aria-label={t('Code')} className="grow mono" value={code} placeholder={t('Paste a code if it asks for one')} spellCheck={false} onChange={(e) => setCode(e.target.value)} /><Button size="sm" disabled={!code.trim()} onClick={() => void codeApi.cli.jobInput(id, code.trim()).then(() => setCode('')).catch((e) => setErr(errText(e)))}>{t('Send')}</Button></div>}
      {st.done && <span className="hint">{st.code === 0 ? t('Done.') : `Ended${st.code !== undefined ? ` (exit ${st.code})` : ''}.`}</span>}
      {err && <span className="error-text" role="alert">{err}</span>}
    </div>
  )
}
const Badge = ({ label, tone }: { label: string; tone: Tone }) => <span className={`badge ${tone}`.trim()}>{label}</span>

/** A section's busy action, last error and last CLI output. `run` wraps one call and says whether it worked. */
function useRun() {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [out, setOut] = useState<CliResult | null>(null)
  const run = useCallback(async (what: string, fn: () => Promise<CliResult | void>): Promise<boolean> => {
    setBusy(what); setErr(null)
    try { const o = await fn(); if (o) setOut(o); return true } catch (e) { setErr(errText(e)); return false } finally { setBusy(null) }
  }, [])
  return { busy, err, out, run, dismiss: () => setErr(null) }
}
const Refresh = ({ busy, onClick }: { busy: boolean; onClick(): void }) => <div className="row"><span className="spacer" /><Button size="sm" variant="ghost" disabled={busy} onClick={onClick}>{t('Refresh')}</Button></div>
/** Ask before a destructive action, so its button only shows busy once the CLI runs. */
const confirmThen = (o: { title: string; body: string; confirmLabel: string }, go: () => void) => void askConfirm({ ...o, danger: true }).then((yes) => { if (yes) go() })

/** A collapsed part of the card. Its body mounts, and so loads, the first time it is opened, then stays. */
function Part({ heading, desc, children }: { heading: string; desc: string; children: () => ReactNode }) {
  const [seen, setSeen] = useState(false)
  return (
    <details className="card" onToggle={(e) => { if (e.currentTarget.open) setSeen(true) }}>
      <summary>{heading}</summary>
      {seen && <div className="stack gap-3"><p className="hint">{desc}</p>{children()}</div>}
    </details>
  )
}

/** One text field and its button (install a plugin, add a marketplace); it clears once the CLI took it. */
function AddField({ label, placeholder, button, busy, check, onAdd }: { label: string; placeholder: string; button: string; busy: boolean; check(v: string): string | null; onAdd(v: string): Promise<boolean> }) {
  const [v, setV] = useState('')
  const bad = v ? check(v) : null
  return (
    <Field label={label} error={bad}>
      {(id) => (
        <form className="row gap" onSubmit={(e) => { e.preventDefault(); if (!check(v)) void onAdd(v.trim()).then((ok) => { if (ok) setV('') }) }}>
          <input id={id} className="grow mono" value={v} placeholder={placeholder} spellCheck={false} onChange={(e) => setV(e.target.value)} />
          <Button type="submit" size="sm" disabled={!!check(v) || busy} loading={busy}>{button}</Button>
        </form>
      )}
    </Field>
  )
}

// ---- Views: data in, callbacks out (rendered by the tests)

export interface McpActs { remove(name: string, scope: string): void; login(name: string): void; logout(name: string): void; add(b: { name: string; scope: McpScope; config: Obj }): Promise<boolean> }
function McpServer({ row, busy, acts }: { row: McpRow; busy: string | null; acts: McpActs }) {
  const [scope, setScope] = useState(removeScope(row.scope))
  return (
    <li className="item-col" aria-label={`MCP server ${row.name}`}>
      <div className="row gap wrap">
        <span className="grow mono truncate">{row.name}</span>
        <Badge label={row.label} tone={row.tone} />
        {row.scope && <span className="hint">{row.scope}</span>}
      </div>
      {row.detail && <span className="hint">{row.detail}</span>}
      <div className="row gap wrap">
        <Button size="sm" variant={row.status === 'needs-auth' ? 'primary' : undefined} disabled={!!busy} loading={busy === `login:${row.name}`} onClick={() => acts.login(row.name)}>{t('Sign in')}</Button>
        <Button size="sm" variant="ghost" disabled={!!busy} loading={busy === `logout:${row.name}`} onClick={() => acts.logout(row.name)}>{t('Sign out')}</Button>
        <span className="spacer" />
        <Select label={`Scope to remove ${row.name} from`} value={scope} options={REMOVE_SCOPES} onChange={setScope} />
        <Button size="sm" variant="danger" disabled={!!busy} loading={busy === `remove:${row.name}`} onClick={() => acts.remove(row.name, scope)}>{t('Remove')}</Button>
      </div>
    </li>
  )
}

function McpAdd({ busy, onAdd }: { busy: boolean; onAdd: McpActs['add'] }) {
  const [name, setName] = useState('')
  const [scope, setScope] = useState<McpScope>('user')
  const [json, setJson] = useState('')
  const c = checkMcpConfig(json), nameErr = name ? mcpNameError(name) : null
  const edit = (v: string) => { setJson(v); const n = checkMcpConfig(v); if (n.ok && n.name && !name.trim()) setName(n.name) } // a pasted mcpServers block names itself
  return (
    <form className="stack gap-3" aria-label={t('Add an MCP server')} onSubmit={(e) => { e.preventDefault(); if (c.ok && !mcpNameError(name)) void onAdd({ name: name.trim(), scope, config: c.config }).then((ok) => { if (ok) { setName(''); setJson('') } }) }}>
      <div className="code-grid">
        <Field label={t('Name')} error={nameErr}>{(id) => <input id={id} className="mono" value={name} placeholder={t('github')} spellCheck={false} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('Scope')}>{(id) => <Select id={id} label={t('Scope')} value={scope} options={SCOPE_OPTIONS} onChange={(v) => setScope(v as McpScope)} />}</Field>
      </div>
      <Field label={t('Config (JSON)')} error={json.trim() && !c.ok ? c.error : null}>
        {(id) => <textarea id={id} className="mono" rows={5} value={json} spellCheck={false} placeholder={t('{"command": "npx", "args": ["-y", "some-server"]}\nor {"type": "http", "url": "https://…"}')} onChange={(e) => edit(e.target.value)} />}
      </Field>
      <div className="row gap"><Button type="submit" size="sm" variant="primary" disabled={!c.ok || !!mcpNameError(name) || busy} loading={busy}>{t('Add server')}</Button></div>
    </form>
  )
}

export function McpView({ rows, listing, error, folders, folder, onFolder, busy, acts }: { rows: McpRow[]; listing?: string; error?: string; folders: { value: string; label: string }[]; folder: string; onFolder(v: string): void; busy: string | null; acts: McpActs }) {
  const Pick = folders.length > 8 ? Combobox : Select
  return (
    <div className="stack gap-3">
      {folders.length > 1 && <Field label={t('Folder')}>{(id) => <Pick id={id} label={t('Folder')} value={folder} options={folders} onChange={onFolder} />}</Field>}
      {error && <Banner kind="error">{error}</Banner>}
      {rows.length ? <ul className="list compact" aria-label={t('MCP servers')}>{rows.map((r) => <McpServer key={`${r.name}:${r.scope ?? ''}`} row={r} busy={busy} acts={acts} />)}</ul> : <p className="hint">{t('No MCP servers.')}</p>}
      {listing && <details className="code-drawer"><summary>{t('What claude mcp list says')}</summary><pre>{listing}</pre></details>}
      <McpAdd busy={busy === 'add'} onAdd={acts.add} />
    </div>
  )
}

export type PluginAction = 'enable' | 'disable' | 'update' | 'uninstall'
export interface PluginActs { act(action: PluginAction, p: PluginRow): void; install(id: string): Promise<boolean>; addMarket(source: string): Promise<boolean>; removeMarket(name: string): void }
export function PluginsView({ plugins, markets, busy, acts }: { plugins: PluginRow[]; markets: MarketRow[]; busy: string | null; acts: PluginActs }) {
  const btn = (a: PluginAction, p: PluginRow, label: string, variant?: 'ghost' | 'danger') => <Button size="sm" variant={variant} disabled={!!busy} loading={busy === `${a}:${p.id}`} onClick={() => acts.act(a, p)}>{label}</Button>
  return (
    <div className="stack gap-3">
      {plugins.length ? (
        <ul className="list compact" aria-label={t('Plugins')}>
          {plugins.map((p) => (
            <li key={`${p.id}:${p.scope ?? ''}`} className="item-col" aria-label={`Plugin ${p.id}`}>
              <div className="row gap wrap">
                <span className="grow truncate"><span className="mono">{p.name}</span>{p.marketplace && <span className="hint"> {t(' from {marketplace}', { marketplace: p.marketplace })}</span>}</span>
                {p.enabled !== null && <Badge label={p.enabled ? t('Enabled') : t('Disabled')} tone={p.enabled ? 'ok' : ''} />}
                {p.version && <span className="hint mono">{p.version}</span>}
                {p.scope && <span className="hint">{p.scope}</span>}
              </div>
              <div className="row gap wrap">
                {p.enabled !== true && btn('enable', p, 'Enable')}
                {p.enabled !== false && btn('disable', p, 'Disable')}
                {btn('update', p, 'Update', 'ghost')}
                <span className="spacer" />
                {btn('uninstall', p, 'Uninstall', 'danger')}
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="hint">{t('No plugins installed.')}</p>}
      <AddField label={t('Install a plugin')} placeholder={t('plugin@marketplace')} button="Install" busy={busy === 'install'} check={(v) => argError(v, 'a plugin, like name@marketplace')} onAdd={acts.install} />
      <h4 className="code-group">{t('Marketplaces')}</h4>
      {markets.length ? (
        <ul className="list compact" aria-label={t('Marketplaces')}>
          {markets.map((m) => (
            <li key={m.name} aria-label={`Marketplace ${m.name}`}>
              <span className="grow truncate"><span className="mono">{m.name}</span>{m.source && <span className="hint"> {m.source}</span>}</span>
              <Button size="sm" variant="danger" disabled={!!busy} loading={busy === `market:${m.name}`} onClick={() => acts.removeMarket(m.name)}>{t('Remove')}</Button>
            </li>
          ))}
        </ul>
      ) : <p className="hint">{t('No marketplaces.')}</p>}
      <AddField label={t('Add a marketplace')} placeholder={t('owner/repo, a git URL or a folder')} button="Add" busy={busy === 'addMarket'} check={(v) => argError(v, 'a GitHub owner/repo, a git URL or a folder')} onAdd={acts.addMarket} />
    </div>
  )
}

export function AgentsView({ agents, busy, now, onAct }: { agents: AgentRow[]; busy: string | null; now: number; onAct(action: AgentAction, a: AgentRow): void }) {
  const btn = (a: AgentAction, row: AgentRow, label: string, variant?: 'ghost' | 'danger') => <Button size="sm" variant={variant} disabled={!!busy} loading={busy === `${a}:${row.id}`} onClick={() => onAct(a, row)}>{label}</Button>
  if (!agents.length) return <p className="hint">{t('No background sessions.')}</p>
  return (
    <ul className="list compact" aria-label={t('Background sessions')}>
      {agents.map((a) => {
        const [label, tone] = a.status ? toneOf(AGENT_WORDS, a.status) : (['', ''] as [string, Tone])
        const since = a.startedAt ? ago(a.startedAt, now) : ''
        return (
          <li key={a.id} className="item-col" aria-label={`Background session ${a.name ?? a.id}`}>
            <div className="row gap wrap">
              <span className="grow truncate">{a.name ?? <span className="mono">{a.id}</span>}</span>
              {label && <Badge label={label} tone={tone} />}
              {a.kind && <span className="hint">{a.kind}</span>}
              {since && <span className="hint">{since === 'now' ? t('started now') : `started ${since} ago`}</span>}
            </div>
            {a.cwd && <span className="hint mono truncate">{a.cwd}</span>}
            <div className="row gap wrap">
              {btn('logs', a, 'Logs')}
              {btn('stop', a, 'Stop', 'ghost')}
              {btn('respawn', a, 'Respawn', 'ghost')}
              <span className="spacer" />
              {btn('rm', a, 'Remove', 'danger')}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function HealthView({ result, busy, onRun }: { result: { ok: boolean; output: string } | null; busy: boolean; onRun(): void }) {
  return (
    <div className="stack gap-3">
      <div className="row gap"><Button size="sm" loading={busy} disabled={busy} onClick={onRun}>{t('Run doctor')}</Button>{result && <Badge label={result.ok ? t('No problems found') : t('Doctor found problems')} tone={result.ok ? 'ok' : 'warn'} />}</div>
      {result?.output && <pre className="code-out" aria-label={t('Doctor output')}>{result.output}</pre>}
    </div>
  )
}

export function AuthView({ info, busy, onLogout, onToken }: { info: AuthInfo; busy: string | null; onLogout(): void; onToken(): void }) {
  const facts = authFacts(info)
  return (
    <div className="stack gap-3">
      <div className="row gap"><Badge label={info.loggedIn === null ? t('Unknown') : info.loggedIn ? t('Signed in') : t('Not signed in')} tone={info.loggedIn ? 'ok' : info.loggedIn === false ? 'warn' : ''} /></div>
      {facts.length > 0 && <div className="stack gap-1" role="list" aria-label={t('Sign-in details')}>{facts.map(([k, v]) => <div key={k} className="row gap" role="listitem"><span className="hint">{k}</span><span className="grow truncate">{v}</span></div>)}</div>}
      <div className="row gap wrap">
        {info.loggedIn !== false && <Button size="sm" variant="danger" disabled={!!busy} loading={busy === 'logout'} onClick={onLogout}>{t('Sign out')}</Button>}
        <Button size="sm" disabled={!!busy} loading={busy === 'token'} onClick={onToken}>{t('Set up a long-lived token')}</Button>
      </div>
      <p className="hint">{t('The token runs Claude Code on a computer that cannot open a browser to sign in. This starts claude setup-token and shows the page it asks you to open.')}</p>
    </div>
  )
}

// ---- Sections: load when opened, run the actions

function McpSection() {
  const { config } = useCodeConfig()
  const [folder, setFolder] = useState('') // '' = the home folder
  const [data, setData] = useState<{ servers: unknown; listing?: string; error?: string } | null>(null)
  const { busy, err, out, run, dismiss } = useRun()
  const repoId = folder || undefined
  const load = useCallback(() => run('load', async () => setData(await codeApi.cli.mcp(repoId))), [run, repoId])
  useEffect(() => { void load() }, [load])
  const done = (title: string) => (r: { output: string }): CliResult => { void load(); return { title, text: r.output } }
  const acts: McpActs = {
    remove: (name, scope) => confirmThen({ title: `Remove the ${name} MCP server?`, body: 'Claude Code forgets its config. Add it again to bring it back.', confirmLabel: t('Remove') },
      () => void run(`remove:${name}`, async () => done(`Removed ${name}`)(await codeApi.cli.removeMcp(name, scope || undefined, repoId)))),
    login: (name) => void run(`login:${name}`, async () => { const r = await codeApi.cli.mcpLogin(name); return { title: `Sign in to ${name}`, text: r.out, url: r.url, ...(r.jobId ? { jobId: r.jobId } : {}) } }),
    logout: (name) => void run(`logout:${name}`, async () => done(`Signed out of ${name}`)(await codeApi.cli.mcpLogout(name))),
    add: (b) => run('add', async () => done(`Added ${b.name}`)(await codeApi.cli.addMcp({ ...b, ...(repoId ? { repoId } : {}) }))),
  }
  const folders = [{ value: '', label: t('Home folder') }, ...(config?.repos ?? []).map((r) => ({ value: r.id, label: r.label || r.path }))]
  return (
    <>
      <Refresh busy={!!busy} onClick={() => void load()} />
      {data ? <McpView rows={mcpRows(data.servers)} listing={data.listing} error={data.error} folders={folders} folder={folder} onFolder={setFolder} busy={busy} acts={acts} /> : !err && <Skeleton lines={2} />}
      <CliOutput r={out} />
      {err && <Banner kind="error" onDismiss={dismiss} onRetry={data ? undefined : () => void load()}>{err}</Banner>}
    </>
  )
}

function PluginsSection() {
  const [data, setData] = useState<{ plugins: PluginRow[]; markets: MarketRow[] } | null>(null)
  const { busy, err, out, run, dismiss } = useRun()
  const load = useCallback(() => run('load', async () => { const r = await codeApi.cli.plugins(); setData({ plugins: readPlugins(r.plugins), markets: readMarketplaces(r.marketplaces) }) }), [run])
  useEffect(() => { void load() }, [load])
  const done = (title: string) => (r: { output: string }): CliResult => { void load(); return { title, text: r.output } }
  const acts: PluginActs = {
    act: (a, p) => {
      const go = () => void run(`${a}:${p.id}`, async () => done(`${cap(a)} ${p.id}`)(await codeApi.cli.plugin(a, p.id, pluginScope(p.scope))))
      if (a === 'uninstall') confirmThen({ title: `Uninstall ${p.name}?`, body: 'Install it again from its marketplace to bring it back.', confirmLabel: t('Uninstall') }, go)
      else go()
    },
    install: (id) => run('install', async () => done(`Install ${id}`)(await codeApi.cli.plugin('install', id))),
    addMarket: (source) => run('addMarket', async () => done(`Added marketplace ${source}`)(await codeApi.cli.addMarketplace(source))),
    removeMarket: (name) => confirmThen({ title: `Remove the ${name} marketplace?`, body: 'Plugins from it can no longer be installed or updated until you add it again.', confirmLabel: t('Remove') },
      () => void run(`market:${name}`, async () => done(`Removed marketplace ${name}`)(await codeApi.cli.removeMarketplace(name)))),
  }
  return (
    <>
      <Refresh busy={!!busy} onClick={() => void load()} />
      {data ? <PluginsView plugins={data.plugins} markets={data.markets} busy={busy} acts={acts} /> : !err && <Skeleton lines={2} />}
      <CliOutput r={out} />
      {err && <Banner kind="error" onDismiss={dismiss} onRetry={data ? undefined : () => void load()}>{err}</Banner>}
    </>
  )
}

function AgentsSection() {
  const [agents, setAgents] = useState<AgentRow[] | null>(null)
  const { busy, err, out, run, dismiss } = useRun()
  const load = useCallback(() => run('load', async () => setAgents(readAgents((await codeApi.cli.agents()).agents))), [run])
  useEffect(() => { void load() }, [load])
  const onAct = (a: AgentAction, row: AgentRow) => {
    const who = row.name ?? row.id
    const go = () => void run(`${a}:${row.id}`, async () => {
      const r = await codeApi.cli.agent(row.id, a)
      if (a !== 'logs') void load()
      return { title: a === 'logs' ? `Logs of ${who}` : `${a === 'rm' ? 'Removed' : a === 'stop' ? 'Stopped' : 'Respawned'} ${who}`, text: r.output }
    })
    if (a === 'rm') confirmThen({ title: `Remove ${who}?`, body: 'Claude Code drops it from its list and deletes its worktree when that is safe. The conversation is kept.', confirmLabel: t('Remove') }, go)
    else go()
  }
  return (
    <>
      <Refresh busy={!!busy} onClick={() => void load()} />
      {agents ? <AgentsView agents={agents} busy={busy} now={Date.now()} onAct={onAct} /> : !err && <Skeleton lines={2} />}
      <CliOutput r={out} />
      {err && <Banner kind="error" onDismiss={dismiss}>{err}</Banner>}
    </>
  )
}

function HealthSection() {
  const [result, setResult] = useState<{ ok: boolean; output: string } | null>(null)
  const { busy, err, run, dismiss } = useRun()
  return (
    <>
      <HealthView result={result} busy={busy === 'doctor'} onRun={() => void run('doctor', async () => setResult(await codeApi.cli.doctor()))} />
      {err && <Banner kind="error" onDismiss={dismiss}>{err}</Banner>}
    </>
  )
}

function AuthSection() {
  const [info, setInfo] = useState<AuthInfo | null>(null)
  const { busy, err, out, run, dismiss } = useRun()
  const load = useCallback(() => run('load', async () => setInfo(readAuth(await codeApi.cli.auth()))), [run])
  useEffect(() => { void load() }, [load])
  const onLogout = () => confirmThen({ title: t('Sign Claude Code out?'), body: 'Coding sessions that use your Claude login stop working until you sign in again.', confirmLabel: t('Sign out') },
    () => void run('logout', async () => { const r = await codeApi.cli.logout(); void load(); return { title: t('Signed out'), text: r.output } }))
  const onToken = () => void run('token', async () => { const r = await codeApi.cli.setupToken(); return { title: t('Set up a long-lived token'), text: r.out, url: r.url, ...(r.jobId ? { jobId: r.jobId } : {}) } })
  return (
    <>
      <Refresh busy={!!busy} onClick={() => void load()} />
      {info ? <AuthView info={info} busy={busy} onLogout={onLogout} onToken={onToken} /> : !err && <Skeleton lines={2} />}
      <CliOutput r={out} />
      {err && <Banner kind="error" onDismiss={dismiss} onRetry={info ? undefined : () => void load()}>{err}</Banner>}
    </>
  )
}

/** Claude Code's own setup, managed from Tabs with the claude CLI on the computer that runs Tabs. Each part loads when opened. */
export function ClaudeSetupCard() {
  return (
    <section className="stack gap-3" aria-label={t('Claude Code setup')}>
      <h3 className="code-group">{t('Claude Code setup')}</h3>
      <p className="hint">{t('Claude Code\'s own MCP servers, plugins, background sessions, health check and sign-in, as the claude CLI on the computer that runs Tabs sees them.')}</p>
      <Part heading={t('MCP servers')} desc={t('Servers Claude Code loads, with the status it reports. Sign in opens the server\'s login in your browser.')}>{() => <McpSection />}</Part>
      <Part heading={t('Plugins')} desc={t('Plugins and the marketplaces they come from. Changes apply to new sessions.')}>{() => <PluginsSection />}</Part>
      <Part heading={t('Background sessions')} desc={t('Sessions Claude Code runs on its own, started outside Tabs (claude agents).')}>{() => <AgentsSection />}</Part>
      <Part heading={t('Health')} desc={t('Runs claude doctor: install, version, settings and connections.')}>{() => <HealthSection />}</Part>
      <Part heading={t('Sign-in')} desc={t('The Claude account the CLI uses. Sessions that use your Claude login run on it.')}>{() => <AuthSection />}</Part>
    </section>
  )
}
