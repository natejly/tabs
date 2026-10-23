import type { Agent, ProviderId } from '@grokbot/protocol'
import type { ToolParam } from './claude.js'
import type { Ctx } from './ctx.js'
import { serverToolName, type ContextGroup } from './plugins/types.js'
import { systemBlocks } from './prompt.js'
import { loadedTools, searchDef } from './toolsearch.js'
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

  // native = Anthropic's server-side search; local = our own `tool_search` for the other providers (each ignores the other's mode).
  const mode = ctx.settings.contextFor(agent).toolSearch
  const anth = !o.provider || o.provider === 'anthropic'
  const many = !o.all && mode === 'auto' && entries.length > TOOL_SEARCH_THRESHOLD
  const search = anth && !o.all && (mode === 'native' || many || (mode === 'local' && entries.length > TOOL_SEARCH_THRESHOLD))
  const local = !anth && !o.all && (mode === 'local' || many)
  const loaded = local && o.session ? loadedTools(ctx, o.session) : []
  const isDeferred = (e: Entry) => !o.all && !e.hot && !!e.def && (anth ? search || (mode !== 'off' && !!e.def.inputSchema) : local && !loaded.includes(e.name)) // raw-schema (third-party) tools are always deferred on Anthropic
  const lazy = entries.filter(isDeferred)
  // Cache-friendly order: always-on tools first, then loaded tools in load order.
  const eager = [...entries.filter((e) => !isDeferred(e) && !(local && loaded.includes(e.name))), ...loaded.flatMap((n) => entries.filter((e) => e.name === n))]
  const searchTool = local && lazy.length ? searchDef(lazy.map((e) => ({ name: e.name, description: e.def!.description }))) : undefined

  // Strict only on the first MAX_STRICT_TOOLS eager client tools (snapshot order); deferred tools never.
  const closed = new Map(entries.filter((e) => e.def).map((e) => [e, e.def!.inputSchema ? { schema: e.def!.inputSchema, bad: true } : closeObjects({ type: 'object', properties: e.def!.properties, required: e.def!.required })]))
  const strictSet = new Set((anth ? eager.filter((e) => e.def && !closed.get(e)!.bad).slice(0, MAX_STRICT_TOOLS) : []))
  const toParam = (e: Entry): ToolParam =>
    e.param ??
    ({
      name: e.def!.name,
      description: e.def!.description,
      ...(strictSet.has(e) ? { strict: true } : {}),
      input_schema: closed.get(e)!.schema,
      ...(anth && isDeferred(e) ? { defer_loading: true } : {}),
    } as ToolParam)

  const params: ToolParam[] = [
    ...(searchTool ? [{ name: searchTool.name, description: searchTool.description, input_schema: closeObjects({ type: 'object', properties: searchTool.properties, required: searchTool.required }).schema } as ToolParam] : []),
    ...(anth && lazy.length ? [{ type: 'tool_search_tool_bm25_20251119', name: TOOL_SEARCH_NAME } as ToolParam] : []),
    ...eager.map(toParam),
    ...(anth ? lazy.map(toParam) : []),
  ]
  // L1: cache breakpoint on the last always-loaded tool (deferred definitions are not part of the cached prefix).
  const last = params.length - lazy.length - 1 // anthropic only (below)
  if (anth && last >= 0) params[last] = { ...params[last], cache_control: { type: 'ephemeral' } } as ToolParam

  return {
    defs: [...(searchTool ? [searchTool] : []), ...[...eager, ...(local ? [] : lazy)].flatMap((e) => (e.def ? [e.def] : []))],
    params,
    owner: new Map([...entries.map((e) => [e.name, e.plugin] as [string, string]), ...(searchTool ? [[searchTool.name, 'core'] as [string, string]] : [])]),
    outbound, untrusted, deferred: lazy.length, local, unloaded: new Set(local ? lazy.map((e) => e.name) : []),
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
  })
}
