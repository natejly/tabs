import { log } from './log.js';
import type { Agent, AnyProviderId } from '@boathouse/protocol'
import type { ToolParam } from './claude.js'
import type { Ctx } from './ctx.js'
import { outboundOf, serverToolName, untrustedOf, type ContextGroup } from './plugins/types.js'
import { systemBlocks } from './prompt.js'
import { intentNames, loadedTools, loadToolsDef, searchDef } from './toolsearch.js'
import { capsOf, providerCaps } from './providers/caps.js'
import { errMsg } from './util.js'
import { TERMINAL_TOOLS } from './tools/terminal.js'
import type { ToolDef, TurnState } from './tools/types.js'

export { TERMINAL_TOOLS }
export const TOOL_SEARCH_THRESHOLD = 15
export const TOOL_SEARCH_NAME = 'tool_search_tool_bm25'
/** API limit on `strict` tools per request. */
export const MAX_STRICT_TOOLS = 20
/** API limit on optional (not in `required`) properties, at any depth, summed over all `strict` tools in a request. */
export const MAX_STRICT_OPTIONAL = 24
const TERMINAL = new Set<string>(TERMINAL_TOOLS)

/** Tool names a subagent of `agent` may use. `granted` undefined = default (no terminal); `[]` = none. `terminal` expands to shell tools. */
export function childToolNames(ctx: Ctx, agent: Agent, granted?: string[]): string[] {
  if (granted === undefined) return [...buildSnapshot(ctx, agent, { child: true }).owner.keys()]
  const only = granted.flatMap((t) => (t === 'terminal' ? [...TERMINAL_TOOLS] : [t])).filter((t) => t !== 'task')
  return [...buildSnapshot(ctx, agent, { child: true, only }).owner.keys()]
}

/** Tool names in `names` that no tool of `agent` carries (a child's set when `child`). */
export function unknownTools(ctx: Ctx, agent: Agent, names: string[], child: boolean): string[] {
  const have = buildSnapshot(ctx, agent, { child, only: names, all: true }).owner
  return names.filter((n) => !have.has(n))
}

export const isWildcardTool = (t: string): boolean => ['*', 'all'].includes(t.trim().toLowerCase())

/** A worker's `tools` allowlist, checked: `["*"]`/`"all"` = the default set (undefined), `terminal` expanded, `task` dropped, unknown or empty-after-resolve = Error the model sees. */
export function resolveChildTools(ctx: Ctx, agent: Agent, names: string[] | undefined): string[] | undefined {
  if (names === undefined) return undefined
  if (!names.length) return []
  if (names.some(isWildcardTool)) return undefined
  const out = names.flatMap((t) => (t === 'terminal' ? [...TERMINAL_TOOLS] : [t])).filter((t) => t !== 'task')
  const bad = unknownTools(ctx, agent, out.filter((t) => !TERMINAL.has(t)), true) // shell tools are a known group even when a gate hides them here
  if (bad.length || !out.length) {
    const avail = [...new Set([...buildSnapshot(ctx, agent, { child: true, all: true }).owner.keys(), 'terminal'])].sort()
    throw new Error(`Unknown tool(s): ${bad.join(', ') || names.join(', ')}. Available: ${avail.slice(0, 60).join(', ')}${avail.length > 60 ? ', …' : ''}. Use ["*"] for all default tools.`)
  }
  return out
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
  /** Tools whose result may carry a labelled untrusted source (`risk.untrustedFrom`). Every plugin's declaration runs (union), so one can never mask another. */
  untrustedFrom: Map<string, ((output: string) => string | undefined)[]>
  deferred: number
  /** Local tool search is on: `tool_search` is offered and the list grows as tools are loaded. */
  local: boolean
  /** Names not loaded yet (local search only): calling one is told to search first. */
  unloaded: Set<string>
}

export interface SnapshotOpts {
  child?: boolean
  /** Restrict to these tool names (heartbeat). */
  only?: string[]
  /** The turn's model provider. Anything but Anthropic: no tool search, no strict. Plugins may swap in `forProvider` tools for any provider. */
  provider?: AnyProviderId
  /** The turn's model id, when known; handed to `forProvider` (e.g. a vision check). */
  model?: string
  /** Message session: its loaded tools (local search) join the list. */
  session?: string
  /** Tools added to this one run only (the routine_report tool of a triggered run). */
  extra?: ToolDef[]
  /** Everything eager: nothing deferred or hidden behind search (for tools that call other tools on the model's behalf). */
  all?: boolean
  /** Offer only `readOnly` tools (server tools left out). Default: on while the Bot's `planMode` is on. */
  readOnly?: boolean
  /** Latest user text: a named namespace is appended after the cache breakpoint for this request. */
  hint?: string
}

/** Constraint keywords strict mode rejects; a tool using any stays non-strict. */
const STRICT_UNSUPPORTED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'maxItems', 'uniqueItems', 'oneOf', 'allOf', 'not'])

export const DESC_MAX = 200
function clipDesc(s: string): string {
  if (s.length <= DESC_MAX) return s
  const cut = s.slice(0, DESC_MAX)
  const dot = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '))
  return (dot >= 80 ? cut.slice(0, dot + 1) : cut).trimEnd()
}
/** Shorten long property descriptions. Strict tools keep additionalProperties; others drop it (only strict mode requires it). */
export function clipSchema(node: unknown, keepClosed: boolean): unknown {
  if (Array.isArray(node)) return node.map((n) => clipSchema(n, keepClosed))
  if (!node || typeof node !== 'object') return node
  const o: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'additionalProperties' && !keepClosed) continue
    if (k === 'description' && typeof v === 'string') o[k] = clipDesc(v)
    else if (k === 'enum' || k === 'const' || k === 'default' || k === 'required') o[k] = v
    else o[k] = clipSchema(v, keepClosed)
  }
  return o
}

/** Deep copy with `additionalProperties:false` on every object node (strict mode needs it at any depth); `bad` = uses a keyword strict can't take, or has a free-form object node (left untouched). */
export function closeObjects(node: unknown, st = { bad: false }): { schema: unknown; bad: boolean } {
  const go = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(go)
    if (!n || typeof n !== 'object') return n
    const o: Record<string, unknown> = {}
    const props = (n as { properties?: unknown }).properties
    const free = n !== node && (n as { type?: unknown }).type === 'object' && (!props || typeof props !== 'object' || !Object.keys(props).length)
    const open = typeof (n as { additionalProperties?: unknown }).additionalProperties === 'object' // schema-valued: closing it would overwrite the schema
    if (free || open) { st.bad = true; return n } // a free-form object cannot be closed: strict would admit only {}
    for (const [k, v] of Object.entries(n)) {
      if (STRICT_UNSUPPORTED.has(k) || (k === 'minItems' && v !== 0 && v !== 1)) st.bad = true
      o[k] = k === 'enum' || k === 'const' || k === 'default' || k === 'required' ? v : go(v)
    }
    if (o.type === 'object' || (o.properties && typeof o.properties === 'object')) o.additionalProperties = false
    return o
  }
  return { schema: go(node), bad: st.bad }
}

/** Properties not listed in their object's `required`, counted at every depth (properties/items/anyOf), as the API's strict-grammar limit does. */
export function optionalParams(schema: unknown): number {
  if (!schema || typeof schema !== 'object') return 0
  const n = schema as { properties?: Record<string, unknown>; required?: unknown; items?: unknown; anyOf?: unknown }
  const req = new Set(Array.isArray(n.required) ? n.required : [])
  const props = n.properties && typeof n.properties === 'object' ? Object.entries(n.properties) : []
  const anyOf = Array.isArray(n.anyOf) ? n.anyOf : []
  return props.reduce((t, [k, v]) => t + (req.has(k) ? 0 : 1) + optionalParams(v), 0) + optionalParams(n.items) + anyOf.reduce<number>((t, v) => t + optionalParams(v), 0)
}

/** A tool whose description depends on the Bot (`describe`) gets it filled in once per snapshot. */
const described = (ctx: Ctx, agent: Agent, def: ToolDef, session?: string): ToolDef => {
  if (!def.describe) return def
  try { return { ...def, description: def.describe(ctx, agent, { session }) } } catch (e) { log.error('tool', `[tool ${def.name}] describe failed: ${errMsg(e)}`); return def }
}

interface Entry { plugin: string; name: string; hot: boolean; def?: ToolDef; param?: ToolParam }

export function buildSnapshot(ctx: Ctx, agent: Agent, o: SnapshotOpts = {}): Snapshot {
  const entries: Entry[] = []
  // Non-hot tools, including ones `when` is hiding. load_tools lists their plugins, and that list must not change when `when` flips.
  const latent: { plugin: string; name: string; pluginName: string }[] = []
  const outbound = new Set<string>()
  const untrusted = new Set<string>()
  const untrustedFrom = new Map<string, ((output: string) => string | undefined)[]>()
  const readOnly = o.readOnly ?? !!agent.planMode
  const caps = o.model ? capsOf(o.model) : undefined // no model known: every capability counts as met
  const noTools = caps?.tools === false // the owner marked this model as unable to call tools: chat only
  for (const m of ctx.plugins.activeFor(agent)) {
    if (o.child && m.id === 'agents') continue // never, even if the allowlist names a tool on it
    if (o.child && m.childExcluded && !o.only) continue
    const v = o.provider ? m.forProvider?.(o.provider, ctx, agent, readOnly, o.model) : undefined
    const granted = !!o.only && !!o.child && (v?.tools ?? m.tools).some((d) => o.only!.includes(d.name)) // a worker naming one of a plugin's tools also gets its reads (heartbeat allowlists stay exact)
    const take = (name: string, ro = false) => {
      if (ctx.plugins.policy(m.id, name) === 'block') return false
      if (o.only) return o.only.includes(name) || (ro && granted)
      if (o.child && TERMINAL.has(name)) return false
      return true
    }
    const shown = (def: ToolDef) => def.when?.(ctx, agent, o.session) !== false && !(caps && def.requires?.some((f) => !caps[f]))
    for (const def of noTools ? [] : v?.tools ?? m.tools) {
      if ((o.child && def.parentOnly) || !take(def.name, !!def.readOnly)) continue
      if (readOnly && !def.readOnly) continue
      const hot = m.hot.includes(def.name)
      if (!hot) latent.push({ plugin: m.id, name: def.name, pluginName: m.name })
      if (!shown(def)) continue
      entries.push({ plugin: m.id, name: def.name, hot, def: described(ctx, agent, def, o.session) })
    }
    for (const param of noTools ? [] : v?.serverTools ?? m.serverTools ?? []) {
      const name = serverToolName(param)
      if (!readOnly && take(name)) entries.push({ plugin: m.id, name, hot: true, param }) // server tools are never deferred
    }
    for (const n of outboundOf(m)) outbound.add(n)
    for (const n of untrustedOf(m)) untrusted.add(n)
    for (const [n, f] of Object.entries(m.risk?.untrustedFrom ?? {})) untrustedFrom.set(n, [...(untrustedFrom.get(n) ?? []), f])
  }
  for (const def of noTools ? [] : o.extra ?? []) entries.push({ plugin: def.plugin ?? 'extra', name: def.name, hot: true, def })
  // Stable order: plugin id, then tool name.
  entries.sort((a, b) => (a.plugin < b.plugin ? -1 : a.plugin > b.plugin ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  // native = Anthropic deferred search. auto + many on Anthropic = scoped (hot tools + load_tools). local = tool_search on other providers.
  const mode = ctx.settings.contextFor(agent).toolSearch
  const anth = caps ? caps.toolSearch : o.provider ? providerCaps(o.provider).toolSearch : false
  const many = !o.all && mode === 'auto' && entries.length > TOOL_SEARCH_THRESHOLD
  const search = anth && !o.all && (mode === 'native' || (mode === 'local' && entries.length > TOOL_SEARCH_THRESHOLD))
  const local = !anth && !o.all && (mode === 'local' || many)
  const scoped = anth && many
  const persisted = (local || scoped) && o.session ? loadedTools(ctx, o.session) : []
  const docs = entries.filter((e) => e.def).map((e) => ({ name: e.name, plugin: e.plugin, pluginName: ctx.plugins.get(e.plugin)?.name ?? e.plugin }))
  const hinted = scoped && o.hint ? intentNames(docs, o.hint).filter((n) => !persisted.includes(n)).sort() : []
  // A tool with `when` that passed is on because the owner opted in. It follows the breakpoint so the prefix stays put.
  const opted = entries.filter((e) => e.def?.when && !e.hot).map((e) => e.name).sort()
  const suffix = [...opted.filter((n) => !persisted.includes(n) && !hinted.includes(n)), ...persisted, ...hinted].filter((n) => entries.some((e) => e.name === n && !e.hot))
  const isDeferred = (e: Entry) => !o.all && !e.hot && !!e.def && (scoped ? !suffix.includes(e.name) : anth ? search || (mode !== 'off' && !!e.def.inputSchema) : local && !persisted.includes(e.name))
  const lazy = entries.filter(isDeferred)
  const stable = entries.filter((e) => !isDeferred(e) && !suffix.includes(e.name))
  const extraEntries = suffix.flatMap((n) => entries.filter((e) => e.name === n))
  const eager = [...stable, ...extraEntries]
  const searchTool = local && lazy.length ? searchDef(lazy.map((e) => ({ name: e.name, description: e.def!.description })), eager.filter((e) => e.def).map((e) => e.name)) : undefined
  const cold = new Map<string, { id: string; name: string; tools: string[] }>()
  for (const e of latent) {
    const g = cold.get(e.plugin) ?? { id: e.plugin, name: e.pluginName, tools: [] }
    g.tools.push(e.name)
    cold.set(e.plugin, g)
  }
  for (const g of cold.values()) g.tools.sort()
  const loadTool = scoped && cold.size ? loadToolsDef([...cold.values()]) : undefined

  // Strict on eager client tools in snapshot order (stable prefix first, so suffix tools never flip earlier flags), while both API limits hold: <= MAX_STRICT_TOOLS tools and <= MAX_STRICT_OPTIONAL optional properties summed; a tool over budget is skipped (non-strict, still offered). Deferred tools never.
  const closed = new Map(entries.filter((e) => e.def).map((e) => [e, e.def!.inputSchema ? { schema: e.def!.inputSchema, bad: true } : closeObjects({ type: 'object', properties: e.def!.properties, required: e.def!.required })]))
  const strictSet = new Set<Entry>()
  let optLeft = MAX_STRICT_OPTIONAL
  // `strictLast` tools are tried after all others, so a tool added later never takes the slot of one that was strict before it.
  if (anth) for (const e of [...eager.filter((x) => !x.def?.strictLast), ...eager.filter((x) => x.def?.strictLast)]) {
    if (!e.def || closed.get(e)!.bad || strictSet.size >= MAX_STRICT_TOOLS) continue
    const o = optionalParams(closed.get(e)!.schema)
    if (o <= optLeft) { strictSet.add(e); optLeft -= o }
  }
  const toParam = (e: Entry): ToolParam =>
    e.param ??
    ({
      name: e.def!.name,
      description: e.def!.description,
      ...(strictSet.has(e) ? { strict: true } : {}),
      input_schema: clipSchema(closed.get(e)!.schema, strictSet.has(e)),
      ...(anth && isDeferred(e) ? { defer_loading: true } : {}),
    } as ToolParam)

  const head: ToolParam[] = [
    ...(searchTool ? [{ name: searchTool.name, description: searchTool.description, input_schema: clipSchema(closeObjects({ type: 'object', properties: searchTool.properties, required: searchTool.required }).schema, false) } as ToolParam] : []),
    ...(loadTool ? [{ name: loadTool.name, description: loadTool.description, input_schema: clipSchema(closeObjects({ type: 'object', properties: loadTool.properties, required: loadTool.required }).schema, false) } as ToolParam] : []),
    ...(anth && !scoped && lazy.length ? [{ type: 'tool_search_tool_bm25_20251119', name: TOOL_SEARCH_NAME } as ToolParam] : []),
    ...stable.map(toParam),
  ]
  // Breakpoint stays on the last always-on tool. Loaded and intent tools follow it, so they do not move the cached prefix.
  if (anth && head.length) head[head.length - 1] = { ...head[head.length - 1], cache_control: { type: 'ephemeral' } } as ToolParam
  const params: ToolParam[] = [...head, ...extraEntries.map(toParam), ...(anth && !scoped ? lazy.map(toParam) : [])]

  return {
    defs: [...(searchTool ? [searchTool] : []), ...(loadTool ? [loadTool] : []), ...[...eager, ...(local ? [] : lazy)].flatMap((e) => (e.def ? [e.def] : []))],
    params,
    owner: new Map([...entries.map((e) => [e.name, e.plugin] as [string, string]), ...(searchTool ? [[searchTool.name, 'core'] as [string, string]] : []), ...(loadTool ? [[loadTool.name, 'core'] as [string, string]] : [])]),
    outbound, untrusted, untrustedFrom, deferred: lazy.length, local, unloaded: new Set(local ? lazy.map((e) => e.name) : []),
  }
}

/** Bytes up to the first cache breakpoint in system and in tools. Volatile blocks after it are not included. */
export function cachePrefix(system: { cache_control?: unknown }[], tools: { cache_control?: unknown }[]): string {
  const sys: typeof system = []
  for (const b of system) { sys.push(b); if (b.cache_control) break }
  const tls: typeof tools = []
  for (const t of tools) { tls.push(t); if (t.cache_control) break }
  return JSON.stringify({ system: sys, tools: tls })
}

/** A plugin's context block with who wrote it (the context panel names it; the prompt does not change). */
export interface ContextPart { plugin: string; label: string; group: ContextGroup; text: string }

/** The plugin `context` blocks in prompt order. One at a time: a hook can depend on an earlier one having finished. */
export async function contextParts(ctx: Ctx, agent: Agent, snap: Snapshot, thread?: string): Promise<ContextPart[]> {
  const owners = new Set(snap.owner.values())
  const parts: ContextPart[] = []
  for (const m of ctx.plugins.list().filter((m) => owners.has(m.id) || m.ambient).sort((a, b) => (a.contextOrder ?? 0) - (b.contextOrder ?? 0))) {
    let blocks: string[] = []
    try { blocks = [(await m.context?.(ctx, agent, (t) => snap.owner.has(t), thread)) ?? []].flat() } catch (e) { log.error('plugin', `[plugin ${m.id}] context failed: ${errMsg(e)}`) }
    for (const text of blocks) parts.push({ plugin: m.id, ...(m.contextInfo?.(text) ?? { label: m.name, group: 'plugin' as const }), text })
  }
  return parts
}

/** The persona system blocks for a Bot: instructions, skills index, not-connected index. */
export async function buildSystem(ctx: Ctx, agent: Agent, snap: Snapshot, thread?: string) {
  // Context index on: skills are listed in the index block, not the persona.
  const skills = ctx.settings.contextFor(agent).contextIndex ? [] : (agent.skills ?? []).filter((n) => !ctx.settings.get().disabledSkills.includes(n)).flatMap((n) => {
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
    computer: active.has('computer'),
    notEnabled: ctx.plugins.notEnabled(agent),
    needsConnect: ctx.plugins.needsConnect(agent),
  })
}

/** P5: a result that carries a declared untrusted source taints the turn. Union only (never clears taint); a throwing declaration fails closed on the owning plugin. */
export function taintFromResult(snap: Pick<Snapshot, 'untrustedFrom' | 'owner'>, turn: Pick<TurnState, 'tainted' | 'sources'>, tool: string, output: string): void {
  for (const f of snap.untrustedFrom.get(tool) ?? []) {
    let src: string | undefined
    try { src = f(output) } catch (e) { log.error('plugin', `[taint] ${tool} untrustedFrom failed: ${errMsg(e)}`); src = snap.owner.get(tool) ?? tool }
    if (src) (turn.tainted = true, turn.sources.add(src))
  }
}
