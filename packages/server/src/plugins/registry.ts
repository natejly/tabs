import { SETTINGS_PATHS } from '@boathouse/protocol'
import { CORE_PLUGIN } from '@boathouse/protocol'
import type { Agent, AgentInput, AppKind, ConnectVia, PluginInfo, PluginState, Skill, ToolPolicy } from '@boathouse/protocol'
import { outboundOf, serverToolName, SKIP_APPROVAL_PLUGINS, type PluginManifest, type PluginStatus, type WidgetAction, type WidgetType } from './types.js'
import { BUILTIN, LEGACY_PLUGINS } from './builtin.js'
import { COLLS, kvGet, kvSet, SCHEMA } from '../db.js'
import type { Ctx } from '../ctx.js'
import type { Target } from '../tools/types.js'
import { checkProvisions, SLOTS } from '../slots.js'
import { log } from '../log.js'
import { errMsg } from '../util.js'
import { startJobs } from './jobs.js'
import { memo, scopeCtx, type Memo } from './scope.js'
import { rawCtx } from '../rawctx.js'

const tableOf = (ddl: string) => /create\s+table\s+(?:if\s+not\s+exists\s+)?["`\[]?(\w+)/i.exec(ddl)?.[1]?.toLowerCase()

/**
 * Safety declarations every manifest must meet, at boot and again on runtime `register`.
 * Function-valued surfaces can't be read statically, so the host_* capability check only sees string surfaces (mac uses strings).
 */
export function checkSafety(m: PluginManifest): void {
  for (const t of m.tools) {
    if (t.skipApproval && !SKIP_APPROVAL_PLUGINS.has(m.id)) throw new Error(`plugin ${m.id}: tool ${t.name} defines skipApproval, which is only for built-ins (${[...SKIP_APPROVAL_PLUGINS].join(', ')})`)
    if (typeof t.surface === 'string' && t.surface.startsWith('host_') && !m.capabilities?.includes('host_shell')) throw new Error(`plugin ${m.id}: tool ${t.name} has surface ${t.surface} but the plugin does not declare the host_shell capability`)
  }
}

/** Collect `collections`/`schema` before the DB opens; two plugins declaring one table fail loudly naming both. */
export function checkDeclarations(ms: PluginManifest[]): { colls: string[]; schema: string[] } {
  const owner = new Map<string, string>(
    [...COLLS, 'audit', 'usage', ...[...SCHEMA.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(\w+)/gi)].map((m) => m[1]!)].map((t) => [t.toLowerCase(), 'core'] as const),
  )
  const claim = (table: string, id: string) => {
    const prev = owner.get(table)
    if (prev !== undefined) throw new Error(`table ${table} declared by both ${prev} and ${id}`)
    owner.set(table, id)
  }
  for (const m of ms) {
    checkSafety(m)
    if ((m.jobs?.length || m.threads || m.start) && !m.halt) throw new Error(`plugin ${m.id}: declares jobs/threads/start but no halt()`)
    for (const c of m.collections ?? []) claim(c.toLowerCase(), m.id)
    for (const s of m.schema ?? []) {
      const t = tableOf(s)
      if (t) claim(t, m.id)
    }
  }
  return { colls: ms.flatMap((m) => m.collections ?? []), schema: ms.flatMap((m) => m.schema ?? []) }
}

/** view -> original, so `view(view(m))` and registry lookups see the real manifest. */
const ORIG = new WeakMap<object, PluginManifest>()
const unview = (m: PluginManifest): PluginManifest => ORIG.get(m) ?? m
/** Kept raw: slots.ts keys by Provision, tools are collected/compared by identity, and `provides` stays on the raw ctx. */
const RAW_KEYS = new Set<string | symbol>(['tools', 'provides'])

/** Provider-only plugins (engines with nothing to show) never appear as apps or suggestions. */
export const providerOnly = (m: PluginManifest): boolean => !!m.provides?.length && !m.tools.length && !m.consumes?.length
export const isHidden = (m: PluginManifest): boolean => !!m.hidden || m.suggestable === false || providerOnly(m)

const SEEN_KEY = 'plugins.installedSeen'
const WAS_READY_KEY = 'plugins.wasReady'
/** Set once the Bots that predate `forEveryBot` have been caught up. */
const CAUGHT_UP_KEY = 'plugins.everyBot'
/** Apps the owner installs or connects (accounts, MCP servers, packages), as opposed to built-in features. */
const installable = (m: PluginManifest): boolean => !isHidden(m) && (!!m.connection || m.id.startsWith('pkg:'))

/** A connection (installed, or flagged `everyBot`): every Bot gets it, existing and later, until the owner turns it off for one (`Agent.pluginsOff`). */
export const forEveryBot = (m: PluginManifest): boolean => m.autoEnable !== false && (installable(m) || !!m.everyBot)

/** Whether the Apps page says a new Bot gets this by default: exactly what defaultIds() gives it, which is every plugin a Bot can use (anything with its own per-Bot switch). The app-wide switch still decides whether it does anything: a package starts off for the whole app after install. */
export const defaultOn = (m: PluginManifest): boolean => !!m.alwaysOn || startsOn(m)
/** In a new Bot's stored list: every plugin with a per-Bot switch (bar one that left it to the owner with `autoEnable: false`), plus the hidden ones marked `defaultEnabled`. */
const startsOn = (m: PluginManifest): boolean => !!m.defaultEnabled || ((!!m.listed || !isHidden(m)) && m.autoEnable !== false)

export const kindOf = (m: PluginManifest): AppKind => (m.connection ? (m.connection.provider === 'mcp' ? 'mcp' : 'account') : 'builtin')

export const toDto = (m: PluginManifest): Omit<PluginInfo, 'state' | 'error'> => ({
  id: m.id, name: m.name, icon: m.icon, version: m.version, description: m.description,
  tools: [...m.tools.map((t) => t.name), ...(m.serverTools ?? []).map(serverToolName)],
  hot: m.hot, outbound: outboundOf(m),
  ...(m.triggers?.length ? { triggers: m.triggers } : {}),
  ...(m.skills ? { skills: m.skills } : {}),
  ...(m.connection ? { connection: m.connection } : {}),
  kind: kindOf(m),
  ...(m.app ? { app: true } : {}),
  ...(m.hidden || m.suggestable === false ? { hidden: true } : {}),
  defaultEnabled: m.defaultEnabled,
  ...(m.requires ? { requires: m.requires } : {}),
  ...(m.provides?.length ? { provides: m.provides.map(({ slot, id, label }) => ({ slot, id, label })) } : {}),
  ...(m.consumes?.length ? { consumes: m.consumes } : {}),
  ...(m.id === CORE_PLUGIN || m.alwaysOn || m.partOfCore ? { alwaysOn: true } : {}),
  ...(m.source ? { source: m.source } : {}),
  ...(m.settings ? { settings: m.settings } : {}),
})

/**
 * The plugin registry (`ctx.plugins`). Built-ins come from `builtin.ts`; Phase 2 plugins that exist only at runtime
 * (`mcp:<id>`) call `register(manifest)` when they connect and `unregister(id)` when they go away.
 */
export class Plugins {
  private map = new Map<string, PluginManifest>()
  private stops: (() => unknown)[] = []
  constructor(private ctx: Ctx) {
    for (const m of BUILTIN) this.register(m)
  }

  private views = new WeakMap<PluginManifest, PluginManifest>()
  /**
   * Per-manifest view (identity-stable, idempotent): reads live from the original, and every ctx-taking hook (also inside inbox, threads, jobs, widgets)
   * gets `scopeCtx(ctx, original)` in place of the registry's raw ctx (violations throw). `tools`/`provides` stay original.
   */
  view(m: PluginManifest): PluginManifest {
    const o = unview(m)
    let v = this.views.get(o)
    if (!v) { v = this.wrap(o, o) as PluginManifest; ORIG.set(v, o); this.views.set(o, v) }
    return v
  }
  private wrap(t: object, owner: PluginManifest): object {
    const m: Memo = new Map()
    const sc = (a: unknown) => (a && typeof a === 'object' && rawCtx(a as Ctx) === rawCtx(this.ctx) ? scopeCtx(this.ctx, owner) : a)
    const nest = (src: unknown, make: () => unknown, k: string | symbol) => memo(m, k, src, make)
    return new Proxy(t, {
      get: (_, k) => {
        const v = Reflect.get(t, k, t)
        if (RAW_KEYS.has(k) || !v || (typeof v !== 'function' && typeof v !== 'object')) return v
        if (typeof v === 'function') return nest(v, () => (...a: unknown[]) => (v as (...x: unknown[]) => unknown).apply(t, a.map(sc)), k)
        if (t === owner && (k === 'inbox' || k === 'threads')) return nest(v, () => this.wrap(v, owner), k)
        if (t === owner && k === 'jobs' && Array.isArray(v)) return nest(v, () => v.map((j) => this.wrap(j, owner)), k)
        if (t === owner && k === 'widgets') return nest(v, () => this.widgets(v as Record<string, WidgetType>, owner), k)
        return v
      },
    })
  }
  /** Widget action `run(ctx, ...)` is a hook too; other fields pass through. */
  private widgets(src: Record<string, WidgetType>, owner: PluginManifest): Record<string, WidgetType> {
    const out: Record<string, WidgetType> = {}
    for (const [type, wt] of Object.entries(src)) {
      const actions: Record<string, WidgetAction> = {}
      for (const [n, a] of Object.entries(wt.actions)) actions[n] = a.run ? { ...a, run: (c, ...r) => a.run!.call(a, rawCtx(c) === rawCtx(this.ctx) ? scopeCtx(this.ctx, owner) : c, ...r) } : a
      out[type] = { ...wt, actions }
    }
    return out
  }

  register(m: PluginManifest): void {
    m = unview(m)
    checkSafety(m)
    checkProvisions(m, this.map.values())
    this.map.set(m.id, m)
    if (this.seen && forEveryBot(m) && !this.seen.has(m.id)) { this.seen.add(m.id); this.saveSeen(); this.enableForAll(m) }
  }
  unregister(id: string): void {
    this.map.delete(id)
    if (this.seen?.delete(id)) this.saveSeen()
  }

  /**
   * Connections are on for every Bot. Storage stays an allowlist (`agent.plugins`); what the owner turned off is remembered in `agent.pluginsOff`,
   * which is what tells "never had it" from "chose off". A kv set of ids already handed out means each is added only the first time it appears.
   * The first boot after `forEveryBot` ignores that set, so Bots holding an older, smaller list catch up. Call once after boot registration.
   */
  syncInstalled(): void {
    const caughtUp = !!kvGet(this.ctx.db, CAUGHT_UP_KEY)
    if (!caughtUp) this.recordPastOffs()
    const prev = new Set<string>(caughtUp ? (JSON.parse(kvGet(this.ctx.db, SEEN_KEY) ?? '[]') as string[]) : [])
    this.seen = prev
    for (const m of this.list()) if (forEveryBot(m) && !prev.has(m.id)) { prev.add(m.id); this.enableForAll(m) }
    this.saveSeen()
    kvSet(this.ctx.db, CAUGHT_UP_KEY, '1')
  }
  /** Switches the owner flipped before `pluginsOff` existed are in the audit log (Settings' per-Bot switch is audited): the latest one per Bot and app counts. */
  private recordPastOffs(): void {
    const last = new Map<string, { agentId: string; pluginId: string; on: boolean }>()
    for (let before: string | undefined; ; ) {
      const page = this.ctx.audit.list({ kinds: ['app_toggled'], limit: 1000, ...(before ? { before } : {}) }) // newest first
      for (const e of page) {
        const pluginId = String(e.data.pluginId), key = `${e.agentId}\n${pluginId}`
        if (e.agentId && !last.has(key)) last.set(key, { agentId: e.agentId, pluginId, on: e.data.enabled === true })
      }
      if (page.length < 1000) break
      before = page[page.length - 1]!.id
    }
    for (const x of last.values()) {
      const a = this.ctx.agents.get(x.agentId)
      if (a && !x.on && !this.idsFor(a).includes(x.pluginId)) this.ctx.agents.switchedOff(a.id, [x.pluginId])
    }
  }
  /** Ids every Bot gets: for a Bot whose list was written by another Bot. */
  everyBotIds(): string[] { return this.list().filter(forEveryBot).map((m) => m.id) }
  private seen?: Set<string>
  private saveSeen(): void { kvSet(this.ctx.db, SEEN_KEY, JSON.stringify([...this.seen!])) }
  /** Add `m` (and the plugins/skills it bundles) to the allowlist of every Bot the owner has not turned it off for. */
  enableForAll(m: PluginManifest): void {
    const b = this.view(m).bundle?.(this.ctx) ?? {}
    const ids = [m.id, ...(b.plugins ?? [])]
    for (const a of this.ctx.agents.list()) {
      if (a.kind !== 'bot' || a.pluginsOff?.includes(m.id)) continue
      const cur = a.plugins ?? this.idsFor(a) // the stored list: the read-time union of Core is not written into it
      this.ctx.agents.update(a.id, { plugins: [...new Set([...cur, ...ids.filter((i) => !a.pluginsOff?.includes(i))])], ...(b.skills ? { skills: [...new Set([...(a.skills ?? []), ...b.skills])] } : {}) })
    }
  }
  /** Ask plugin `id` to run its `serve` hook; runs under its own scoped ctx (see `PluginManifest.serve`). */
  async call<T = unknown>(id: string, name: string, ...args: unknown[]): Promise<T> {
    const m = this.map.get(id)
    if (!m?.serve) throw new Error(`plugin ${id} serves nothing`)
    return (await this.view(m).serve!(this.ctx, name, ...args)) as T
  }
  /** True only for a manifest that ships in BUILTIN (by id and by object identity); MCP and runtime-registered manifests never are. */
  isBuiltin(id: string): boolean {
    const m = this.map.get(id)
    return !!m && BUILTIN.includes(m)
  }
  get(id: string): PluginManifest | undefined {
    const known = this.map.get(id)
    return known && this.view(known)
  }
  list(): PluginManifest[] {
    return [...this.map.values()].map((m) => this.view(m))
  }
  /** Fire `onAgentCreate` for a Bot the owner asked for (API or an accepted suggestion). Fire-and-forget; errors are logged. */
  agentCreated(a: Agent, input: AgentInput): void {
    for (const p of this.list()) void Promise.resolve().then(() => p.onAgentCreate?.(this.ctx, a, input)).catch((e) => log.error('plugin', `[plugin ${p.id}] onAgentCreate failed: ${errMsg(e)}`))
  }
  /** Run `onAgentCopy` for a duplicated Bot. A throw is the caller's: it must undo the copy. */
  agentCopied(from: Agent, to: Agent): void { for (const p of this.list()) p.onAgentCopy?.(this.ctx, from, to) }
  /** Some plugin's record is what this routine is for (see `ownsRoutine`). */
  ownsRoutine(routineId: string): boolean { return this.list().some((p) => p.ownsRoutine?.(this.ctx, routineId)) }
  /** The plugin whose conversation driver owns thread `id`, if any. */
  threadDriver(id: string): PluginManifest | undefined {
    return this.list().find((p) => p.threads?.owns(this.ctx, id))
  }

  /** Ask the plugins that offer a connect prompt to show one for `m` (see `connectPrompt`); the first that shows one wins. */
  showConnect(t: Target, m: PluginManifest, o: { source: string; suggest?: boolean }): string | undefined {
    for (const p of this.list()) { const s = p.connectPrompt?.(this.ctx, t, m, o); if (s) return s }
    return undefined
  }

  /** Settings › Connections: the owner turned this plugin off for the whole app. */
  isOff(id: string): boolean { return this.offTest()(id) }

  /** `isOff` for a loop over many plugins: settings are read (and parsed) once, not once per plugin. */
  offTest(): (id: string) => boolean {
    const off = this.ctx.settings.get().disabledPlugins
    return (id) => { const m = this.map.get(id); return id !== CORE_PLUGIN && !m?.partOfCore && !m?.alwaysOn && off.includes(id) } // a stale disabledPlugins entry must not turn off a folded or always-on plugin
  }

  /** A skill that a plugin manages (source `pkg:<id>`) is usable only while that plugin is ready. */
  skillOk(s: Pick<Skill, 'source'>): boolean {
    const owner = s.source.includes(':') ? this.get(s.source) : undefined
    return !s.source.includes(':') || (!!owner && this.status(owner).state === 'ready')
  }

  /** Readiness of the plugin itself, independent of any Bot. */
  status(m: PluginManifest): PluginStatus {
    if (this.isOff(m.id)) return { state: 'needs_connection', hint: m.app || m.connection ? `Turned off. Turn it on from ${SETTINGS_PATHS.apps}.` : `Turned off in ${SETTINGS_PATHS.builtIn}.` }
    let st: PluginStatus
    try {
      st = this.view(m).status?.(this.ctx) ?? { state: 'ready' }
    } catch (e) {
      return { state: 'error', error: errMsg(e) }
    }
    if (st.state !== 'ready') return st
    // A consumer is only as ready as its slots' global providers. Client slots depend on the request, so their routes check them.
    for (const slot of m.consumes ?? []) {
      if (SLOTS[slot].side === 'client') continue
      const s = this.ctx.slots.status(slot)
      if (s.state === 'ready') continue
      const msg = (s.state === 'error' ? s.error : s.state === 'needs_connection' ? (s.hint ?? 'needs setup') : 'needs review').replace(/[.\s]+$/, '')
      const prov = s.provider ? ` (${this.ctx.slots.providers(slot).find((x) => x.p.id === s.provider)?.p.label ?? s.provider})` : ''
      if (SLOTS[slot].side === 'agent' && s.state === 'needs_connection' && !s.provider) return s // nothing paired: the slot's own hint says what to do; no provider to choose
      return { state: 'needs_connection', hint: `${SLOTS[slot].label}${prov} is not ready: ${msg}. Choose or fix a provider in ${SETTINGS_PATHS.engines}.` }
    }
    return st
  }

  /** How the owner connects `m`: its own descriptor, else by connection type; a consumer whose engine is missing opens Settings › Connections. */
  connectVia(m: PluginManifest): ConnectVia {
    m = this.view(m)
    const own = m.connectVia?.(this.ctx)
    if (own) return own
    if (m.connection) return { kind: m.connection.provider === 'mcp' ? 'mcp' : 'oauth' }
    const ownReady = (() => { try { return (m.status?.(this.ctx) ?? { state: 'ready' }).state === 'ready' } catch { return false } })()
    return ownReady && !this.isOff(m.id) && m.consumes?.length ? { kind: 'open', target: 'settings:connections' } : { kind: 'open', target: 'app' }
  }

  /** Agent-facing text for a plugin that needs connecting, with the deep link the owner can click. */
  connectNote(m: PluginManifest, hint?: string): string {
    return `${m.name} needs connecting${hint ? `: ${hint.replace(/[.\s]+$/, '')}` : ''}. The owner can connect it here: boathouse://connect/${m.id}`
  }

  /** Test seam (createCtx): ids a new Bot gets on top of the manifests' defaults. */
  extraDefaults: string[] = []
  /** Test seam (createCtx): replaces the rule for what a new Bot gets, so the suite's Bots keep the smaller set its fixtures were written against. */
  defaultRule?: (m: PluginManifest) => boolean
  defaultIds(): string[] {
    const rule = this.defaultRule ?? startsOn
    return this.list().filter((m) => rule(m) || this.extraDefaults.includes(m.id)).map((m) => m.id)
  }

  /** Plugin ids a Bot has turned on (`core` always; unmigrated Bots get the pre-v3 set). Unknown ids are kept so a reconnecting MCP server comes back enabled. */
  idsFor(agent: Agent): string[] {
    const ids = agent.plugins ?? LEGACY_PLUGINS
    const on = this.list().filter((m) => (m.alwaysOn || m.partOfCore) && m.id !== CORE_PLUGIN).map((m) => m.id) // always-on plugins; partOfCore is a read-time union, so stored lists stay as they were
    return [CORE_PLUGIN, ...on, ...ids.filter((i) => i !== CORE_PLUGIN && !on.includes(i))]
  }

  /** Manifests that are enabled for the Bot AND ready: these contribute tools. */
  activeFor(agent: Agent): PluginManifest[] {
    const on = this.idsFor(agent).flatMap((id) => {
      const m = this.get(id)
      return m && this.status(m).state === 'ready' ? [m] : []
    })
    // Providers of the slots those plugins use bring their extra tools into the turn.
    const have = new Set(on.map((m) => m.id))
    const extra = this.ctx.slots.providerPlugins([...new Set(on.flatMap((m) => m.consumes ?? []))], agent).filter((id) => !have.has(id)).flatMap((id) => this.get(id) ?? [])
    return [...on, ...extra]
  }

  info(m: PluginManifest, agent?: Agent): PluginInfo {
    const st = this.status(m)
    const on = m.id === CORE_PLUGIN || (agent ? this.idsFor(agent).includes(m.id) : false)
    const state: PluginState = st.state === 'ready' ? (on ? 'enabled' : 'available') : st.state
    return { ...toDto(m), state, ...(st.state === 'error' ? { error: st.error } : {}) }
  }

  /** P3: `GET /api/plugins`. */
  catalog(agent?: Agent): PluginInfo[] {
    return this.list().map((m) => this.info(m, agent))
  }

  /** Effective policy of one tool: the owner's global override, else the plugin's default (connected-app writes ask first; so does every MCP tool unless it is marked `readOnly`, which is allowed). */
  policy(pluginId: string | undefined, tool: string): ToolPolicy {
    const stored = this.ctx.settings.get().toolPolicy[tool]
    if (stored === 'allow' && this.noAllow(pluginId, tool)) return 'ask' // a stored Allow on a tool that accepts only Ask or Block counts as Ask
    return stored ?? this.defaultPolicy(pluginId, tool)
  }
  /** Whether the plugin lists the tool in `risk.noAllow` (Allow is refused for it). */
  noAllow(pluginId: string | undefined, tool: string): boolean {
    return !!pluginId && !!this.get(pluginId)?.risk?.noAllow?.includes(tool)
  }
  defaultPolicy(pluginId: string | undefined, tool: string): ToolPolicy {
    const c = pluginId ? this.get(pluginId) : undefined
    if (!c?.connection) return 'allow'
    if (outboundOf(c).includes(tool)) return 'ask'
    if (c.connection.provider === 'mcp') return c.tools.find((t) => t.name === tool)?.readOnly ? 'allow' : 'ask'
    return 'allow'
  }

  /** Run every plugin's `start` (after migrate); `stop()` ends them. */
  start(): void {
    for (const p of this.list()) {
      try {
        const stop = p.start?.(this.ctx)
        if (stop) this.stops.push(stop)
      } catch (e) { log.error('plugin', `[plugin ${p.id}] start failed: ${errMsg(e)}`) }
    }
    this.stops.push(startJobs(this.ctx, this.list()))
  }
  /** Runs every stop; resolves once the async ones settle, or after `timeoutMs` so a hung stop cannot hold shutdown. */
  async stop(timeoutMs = 3000): Promise<void> {
    const pending: Promise<unknown>[] = []
    for (const s of this.stops.splice(0)) {
      try {
        const r = s()
        if (r instanceof Promise) pending.push(r.catch((e) => log.error('plugin', `[plugin] stop failed: ${errMsg(e)}`)))
      } catch (e) { log.error('plugin', `[plugin] stop failed: ${errMsg(e)}`) }
    }
    if (!pending.length) return
    let t: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.allSettled(pending), new Promise((r) => { t = setTimeout(r, timeoutMs) })])
    clearTimeout(t)
  }

  /** P3: names for the prompt's one-line "not connected" index: plugins with tools that this Bot has not enabled. */
  notEnabled(agent: Agent): string[] {
    const on = new Set(this.idsFor(agent))
    const fresh = new Set(this.connectable(agent).filter((x) => !x.expected).map((x) => x.m.id)) // on by default, never connected: available, not broken
    return this.list().filter((m) => (!on.has(m.id) || fresh.has(m.id)) && m.suggestable !== false && !providerOnly(m) && !this.isOff(m.id) && (m.tools.length || m.serverTools?.length || m.suggestable === true)).map((m) => `${m.name} (${m.id})`)
  }

  /**
   * "Available, not broken": a default-on app the owner never connected. It counts as "enabled but not connected" only when the owner chose it
   * (not a default) or it was seen ready once (a lapse). Readiness is stamped here, on every prompt build, in `plugins.wasReady`.
   */
  private expected(m: PluginManifest, ready: boolean): boolean {
    const raw = kvGet(this.ctx.db, WAS_READY_KEY)
    const was = new Set<string>(raw ? (JSON.parse(raw) as string[]) : [])
    if (ready && !was.has(m.id)) { was.add(m.id); kvSet(this.ctx.db, WAS_READY_KEY, JSON.stringify([...was])) }
    return was.has(m.id) || !m.defaultEnabled
  }
  private connectable(agent: Agent): { m: PluginManifest; st: PluginStatus; expected: boolean }[] {
    return this.idsFor(agent).flatMap((id) => {
      const m = this.get(id)
      if (!m || id === CORE_PLUGIN || this.isOff(id) || !((Array.isArray(m.tools) && m.tools.length) || (!isHidden(m) && (m.serverTools?.length || m.connection)))) return [] // only what brings tools can be missing them: a hidden one with tools (voice) counts, a feature without any (backups) does not
      const st = this.status(m)
      const expected = this.expected(m, st.state === 'ready')
      return st.state === 'needs_connection' ? [{ m, st, expected }] : []
    })
  }

  /** Plugins this Bot has enabled whose tools are missing until the owner connects them, and that the owner chose or had connected. */
  needsConnect(agent: Agent): string[] {
    return this.connectable(agent).filter((x) => x.expected).map(({ m, st }) => `${m.name} (${m.id})${st.state === 'needs_connection' && st.hint ? `: ${st.hint.replace(/[.\s]+$/, '')}` : ''}`)
  }

  /**
   * P6: revocation. Drops spilled outputs tagged `source: <pluginId>`, lets that plugin clear its own stores, and calls
   * every plugin's `purgeSource` (what came from that source). Phase 2 calls this when a provider/server is
   * disconnected. The audit log keeps the record.
   */
  async purgeSource(pluginId: string): Promise<{ outputs: number; plugins: Record<string, number> }> {
    const { ctx } = this
    const errors: string[] = []
    const fail = (id: string, what: string, e: unknown) => {
      errors.push(id)
      log.error('plugin', `[plugin ${id}] ${what} failed: ${errMsg(e)}`)
    }
    const outputs = ctx.outputs.purgeSource(pluginId)
    try { await this.get(pluginId)?.purge?.(ctx) } catch (e) { fail(pluginId, 'purge', e) }
    const plugins: Record<string, number> = {}
    for (const p of this.list()) {
      try { if (p.purgeSource) plugins[p.id] = await p.purgeSource(ctx, pluginId) } catch (e) { fail(p.id, 'purgeSource', e) }
    }
    ctx.audit.log('plugin_purged', undefined, { pluginId, outputs, plugins, ...(errors.length ? { errors } : {}) })
    return { outputs, plugins }
  }
}
