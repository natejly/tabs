import type { Agent, ProviderId } from '@grokbot/protocol'
import type { ToolParam } from './claude.js'
import type { Ctx } from './ctx.js'
import { serverToolName, type ContextGroup } from './plugins/types.js'
import { systemBlocks } from './prompt.js'
import { LOAD_NAMESPACE, loadedTools, namespaceDef, searchDef, type NsGroup } from './toolsearch.js'
import { errMsg } from './util.js'
import { TERMINAL_TOOLS } from './tools/terminal.js'
import type { ToolDef } from './tools/types.js'

export { TERMINAL_TOOLS }
export const TOOL_SEARCH_THRESHOLD = 15
export const TOOL_SEARCH_NAME = 'tool_search_tool_bm25'
/** API limit on `strict` tools per request. */
export const MAX_STRICT_TOOLS = 20
const TERMINAL = new Set<string>(TERMINAL_TOOLS)

/** Tool names a subagent of `agent` may use. `granted` undefined = default (no terminal); `[]` = none. `terminal` expands to shell tools. */
export function childToolNames(ctx: Ctx, agent: Agent, granted?: string[]): string[] {
  if (granted === undefined) return [...buildSnapshot(ctx, agent, { child: true }).owner.keys()]
  const only = granted.flatMap((t) => (t === 'terminal' ? [...TERMINAL_TOOLS] : [t])).filter((t) => t !== 'task')
  return [...buildSnapshot(ctx, agent, { child: true, only }).owner.keys()]
}

/** L1: the tool list of a session, computed once per turn boundary and reused byte-for-byte for every request until the plugin set changes. */
export interface Snapshot {
  /** Client tools in request order (for dispatch). */
  defs: ToolDef[]
  /** What goes into `tools`. */
  params: ToolParam[]
  /** tool name -> owning plugin id (server tools included). */
  owner: Map<string, string>
  outbound: Set<string>
  /** Tools whose results are untrusted: P5 taint sources. */
  untrusted: Set<string>
  deferred: number
  /** Local tool search is on: `tool_search` / `load_namespace` are offered and the list grows as tools are loaded. */
  local: boolean
  /** Names whose schemas were left out (namespace mode). A call by name still runs and loads the schema for later turns. */
  unloaded: Set<string>
  /** Unloaded plugin namespaces, sorted by id. Empty when every tool is already in the request. */
  namespaces: { id: string; name: string }[]
}

export interface SnapshotOpts {
  child?: boolean
  /** Restrict to these tool names (heartbeat). */
  only?: string[]
  /** The turn's model provider. Anything but Anthropic: no tool search, no strict. Plugins may swap in `forProvider` tools for any provider. */
  provider?: ProviderId
  /** Message session: its loaded tools (local search) join the list. */
  session?: string
  /** Tools added to this one run only (the routine_report tool of a triggered run). */
  extra?: ToolDef[]
  /** Everything eager: nothing deferred or hidden behind search (for tools that call other tools on the model's behalf). */
  all?: boolean
}

/** Constraint keywords strict mode rejects; a tool using any stays non-strict. */
const STRICT_UNSUPPORTED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'maxItems', 'uniqueItems', 'oneOf', 'allOf', 'not'])

/** Deep copy with `additionalProperties:false` on every object node (strict mode needs it at any depth); `bad` = uses a keyword strict can't take. */
export function closeObjects(node: unknown, st = { bad: false }): { schema: unknown; bad: boolean } {
  const go = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(go)
    if (!n || typeof n !== 'object') return n
    const o: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(n)) {
      if (STRICT_UNSUPPORTED.has(k) || (k === 'minItems' && v !== 0 && v !== 1)) st.bad = true
      o[k] = k === 'enum' || k === 'const' || k === 'default' || k === 'required' ? v : go(v)
    }
    if (o.type === 'object' || (o.properties && typeof o.properties === 'object')) o.additionalProperties = false
    return o
  }
  return { schema: go(node), bad: st.bad }
}

/** A tool whose description depends on the Bot (`describe`) gets it filled in once per snapshot. */
const described = (ctx: Ctx, agent: Agent, def: ToolDef, session?: string): ToolDef => {
  if (!def.describe) return def
  try { return { ...def, description: def.describe(ctx, agent, { session }) } } catch (e) { console.error(`[tool ${def.name}] describe failed: ${errMsg(e)}`); return def }
}

interface Entry { plugin: string; name: string; hot: boolean; def?: ToolDef; param?: ToolParam }

export function buildSnapshot(ctx: Ctx, agent: Agent, o: SnapshotOpts = {}): Snapshot {
  const entries: Entry[] = []
  const outbound = new Set<string>()
  const untrusted = new Set<string>()
  const hostFirst = ctx.settings.get().taskLocation === 'host'
  for (const m of ctx.plugins.activeFor(agent)) {
    if (o.child && m.id === 'agents') continue // never, even if the allowlist names a tool on it
    if (o.child && m.childExcluded && !o.only) continue
    const take = (name: string) => {
      if (ctx.plugins.policy(m.id, name) === 'block') return false
      if (o.only) return o.only.includes(name)
      if (o.child && TERMINAL.has(name)) return false
      return true
    }
    const shown = (def: ToolDef) => def.when?.(ctx, agent) !== false
    const v = m.forProvider?.(o.provider ?? 'anthropic', ctx, agent)
    for (const def of v?.tools ?? m.tools) {
      if ((o.child && def.parentOnly) || !take(def.name) || !shown(def)) continue
      entries.push({ plugin: m.id, name: def.name, hot: m.hot.includes(def.name) || (hostFirst && def.name.startsWith('host_')), def: described(ctx, agent, def, o.session) })
    }
    for (const param of v?.serverTools ?? m.serverTools ?? []) {
      const name = serverToolName(param)
      if (take(name)) entries.push({ plugin: m.id, name, hot: true, param }) // server tools are never deferred
    }
    for (const n of m.outbound) outbound.add(n)
    for (const n of m.untrusted ?? []) untrusted.add(n)
  }
  for (const def of o.extra ?? []) entries.push({ plugin: def.plugin ?? 'extra', name: def.name, hot: true, def })
  // Stable order: plugin id, then tool name.
  entries.sort((a, b) => (a.plugin < b.plugin ? -1 : a.plugin > b.plugin ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  // native = Anthropic's server-side search (schemas still sent, deferred). namespace = core + hot tools only; other plugins load on demand.
  const mode = ctx.settings.contextFor(agent).toolSearch
  const anth = !o.provider || o.provider === 'anthropic'
  const many = !o.all && entries.length > TOOL_SEARCH_THRESHOLD
  const nativeSearch = anth && !o.all && (mode === 'native' || (mode === 'local' && many))
  const namespaceMode = !o.all && !nativeSearch && ((mode === 'local' && !anth) || (mode === 'auto' && many))
  const loaded = namespaceMode && o.session ? loadedTools(ctx, o.session) : []
  // Core-plugin tools and hot tools are the cached prefix. Raw-schema tools stay deferred on Anthropic outside namespace mode.
  const always = (e: Entry) => e.hot || e.plugin === 'core' || !e.def
  const isDeferred = (e: Entry) => {
    if (o.all || always(e)) return false
    if (namespaceMode) return !loaded.includes(e.name)
    if (nativeSearch) return true
    return !!(anth && mode !== 'off' && e.def?.inputSchema)
  }
  const lazy = entries.filter(isDeferred)
  // Cache-friendly order: always-on tools first (stable), then tools loaded this session.
  const core = entries.filter((e) => !isDeferred(e) && !(namespaceMode && loaded.includes(e.name)))
  const loadedEntries = loaded.flatMap((n) => entries.filter((e) => e.name === n && !isDeferred(e)))
  const groups: NsGroup[] = []
  if (namespaceMode) {
    const by = new Map<string, NsGroup>()
    for (const e of lazy) {
      let g = by.get(e.plugin)
      if (!g) { g = { id: e.plugin, name: ctx.plugins.get(e.plugin)?.name ?? e.plugin, tools: [] }; by.set(e.plugin, g); groups.push(g) }
      if (e.def) g.tools.push({ name: e.name, description: e.def.description })
    }
    groups.sort((a, b) => (a.id < b.id ? -1 : 1))
  }
  // Stay in the prefix once any tool is loaded, so the cached prefix does not shrink. A heartbeat allowlist (`only`) with nothing left to load omits them.
  const keepSearch = namespaceMode && (lazy.length > 0 || loaded.length > 0 || !o.only)
  const searchTool = keepSearch ? searchDef(lazy.flatMap((e) => (e.def ? [{ name: e.name, description: e.def.description }] : []))) : undefined
  const nsTool = namespaceMode && (groups.length > 0 || loaded.length > 0) ? namespaceDef(groups) : undefined

  // Strict only on the first MAX_STRICT_TOOLS eager client tools (snapshot order); deferred tools never.
  const closed = new Map(entries.filter((e) => e.def).map((e) => [e, e.def!.inputSchema ? { schema: e.def!.inputSchema, bad: true } : closeObjects({ type: 'object', properties: e.def!.properties, required: e.def!.required })]))
  const strictSet = new Set((anth ? [...core, ...loadedEntries].filter((e) => e.def && !closed.get(e)!.bad).slice(0, MAX_STRICT_TOOLS) : []))
  const toParam = (e: Entry): ToolParam =>
    e.param ??
    ({
      name: e.def!.name,
      description: e.def!.description,
      ...(strictSet.has(e) ? { strict: true } : {}),
      input_schema: closed.get(e)!.schema,
      ...(anth && isDeferred(e) ? { defer_loading: true } : {}),
    } as ToolParam)

  const fn = (d: { name: string; description: string; properties: Record<string, object>; required: string[] }): ToolParam =>
    ({ name: d.name, description: d.description, input_schema: closeObjects({ type: 'object', properties: d.properties, required: d.required }).schema } as ToolParam)
  const serverSearch = anth && !namespaceMode && lazy.length
  const params: ToolParam[] = [
    ...(serverSearch ? [{ type: 'tool_search_tool_bm25_20251119', name: TOOL_SEARCH_NAME } as ToolParam] : []),
    ...core.map(toParam),
    ...(searchTool ? [fn(searchTool)] : []),
    ...(nsTool ? [fn(nsTool)] : []),
    ...loadedEntries.map(toParam),
    ...(anth && !namespaceMode ? lazy.map(toParam) : []),
  ]
  // Cache breakpoint on the last always-sent tool. Loaded namespaces are appended after it, so the prefix stays byte-identical.
  const stable = (serverSearch ? 1 : 0) + core.length + (searchTool ? 1 : 0) + (nsTool ? 1 : 0)
  const last = stable - 1
  if (anth && last >= 0) params[last] = { ...params[last], cache_control: { type: 'ephemeral' } } as ToolParam

  return {
    // Cold tools stay callable (approvals, allowlist) even when their schemas are left out of `params`.
    defs: [...(searchTool ? [searchTool] : []), ...(nsTool ? [nsTool] : []), ...[...core, ...loadedEntries, ...lazy].flatMap((e) => (e.def ? [e.def] : []))],
    params,
    owner: new Map([
      ...entries.map((e) => [e.name, e.plugin] as [string, string]),
      ...(searchTool ? [[searchTool.name, 'core'] as [string, string]] : []),
      ...(nsTool ? [[LOAD_NAMESPACE, 'core'] as [string, string]] : []),
    ]),
    outbound, untrusted, deferred: lazy.length, local: namespaceMode,
    unloaded: new Set(namespaceMode ? lazy.map((e) => e.name) : []),
    namespaces: groups.map(({ id, name }) => ({ id, name })),
  }
}

/** A plugin's context block with who wrote it (the context panel names it; the prompt does not change). */
export interface ContextPart { plugin: string; label: string; group: ContextGroup; text: string }

/** The plugin `context` blocks in prompt order. */
export async function contextParts(ctx: Ctx, agent: Agent, snap: Snapshot, thread?: string): Promise<ContextPart[]> {
  const owners = new Set(snap.owner.values())
  const parts: ContextPart[] = []
  for (const m of ctx.plugins.list().filter((m) => owners.has(m.id) || m.ambient).sort((a, b) => (a.contextOrder ?? 0) - (b.contextOrder ?? 0))) { // awaited one at a time
    let blocks: string[] = []
    try { blocks = [(await m.context?.(ctx, agent, (t) => snap.owner.has(t), thread)) ?? []].flat() } catch (e) { console.error(`[plugin ${m.id}] context failed: ${errMsg(e)}`) }
    for (const text of blocks) parts.push({ plugin: m.id, ...(m.contextInfo?.(text) ?? { label: m.name, group: 'plugin' as const }), text })
  }
  return parts
}

/** The persona system blocks for a Bot: instructions, skills index, not-connected index. */
export async function buildSystem(ctx: Ctx, agent: Agent, snap: Snapshot, thread?: string) {
  // Context index on: skills are listed in the index block, not the persona.
  const skills = ctx.settings.contextFor(agent).contextIndex ? [] : (agent.skills ?? []).flatMap((n) => {
    const s = ctx.skills.verified(n)
    return s && ctx.plugins.skillOk(s) ? [{ name: s.name, description: s.description }] : []
  })
  const mods = ctx.plugins.list()
  const owners = new Set(snap.owner.values())
  const active = new Set(ctx.plugins.activeFor(agent).map((m) => m.id))
  return systemBlocks(agent, {
    // A tool-less plugin that opts in with `suggestable: true` (a package) speaks whenever the Bot has it.
    guides: mods.flatMap((m) => (m.guide && (owners.has(m.id) || (m.suggestable === true && !m.tools.length && active.has(m.id))) ? [m.guide] : [])),
    context: (await contextParts(ctx, agent, snap, thread)).map((p) => p.text),
    skills,
    taskLocation: ctx.settings.get().taskLocation,
    notEnabled: ctx.plugins.notEnabled(agent),
    needsConnect: ctx.plugins.needsConnect(agent),
    namespaces: snap.namespaces.length
      ? `Tool namespaces not loaded yet (call load_namespace {namespace}; a loaded namespace stays for this conversation):\n${snap.namespaces.map((n) => `- ${n.id}: ${n.name}`).join('\n')}`
      : undefined,
  })
}
