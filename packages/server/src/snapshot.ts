import type { Agent, ProviderId } from '@grokbot/protocol'
import type { ToolParam } from './claude.js'
import type { Ctx } from './ctx.js'
import { serverToolName } from './plugins/types.js'
import { systemBlocks } from './prompt.js'
import { errMsg } from './util.js'
import type { ToolDef } from './tools/types.js'

/** Plugins that subagent children never get: no recursion, no owner's Mac, no schedules. */
const CHILD_EXCLUDED = new Set(['agents', 'mac', 'routines'])
export const TOOL_SEARCH_THRESHOLD = 15
export const TOOL_SEARCH_NAME = 'tool_search_tool_bm25'
/** API limit on `strict` tools per request. */
export const MAX_STRICT_TOOLS = 20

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
}

export interface SnapshotOpts {
  child?: boolean
  /** Restrict to these tool names (heartbeat). */
  only?: string[]
  /** The turn's model provider. Anything but Anthropic: no tool search, no strict, plugins swap in `forProvider` tools. */
  provider?: ProviderId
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

interface Entry { plugin: string; name: string; hot: boolean; def?: ToolDef; param?: ToolParam }

export function buildSnapshot(ctx: Ctx, agent: Agent, o: SnapshotOpts = {}): Snapshot {
  const entries: Entry[] = []
  const outbound = new Set<string>()
  const untrusted = new Set<string>()
  for (const m of ctx.plugins.activeFor(agent)) {
    if (o.child && CHILD_EXCLUDED.has(m.id)) continue
    const take = (name: string) => (!o.only || o.only.includes(name)) && ctx.plugins.policy(m.id, name) !== 'block'
    const v = o.provider && o.provider !== 'anthropic' ? m.forProvider?.(o.provider, ctx) : undefined
    for (const def of v?.tools ?? m.tools) {
      if ((o.child && def.parentOnly) || !take(def.name)) continue
      entries.push({ plugin: m.id, name: def.name, hot: m.hot.includes(def.name), def })
    }
    for (const param of v?.serverTools ?? m.serverTools ?? []) {
      const name = serverToolName(param)
      if (take(name)) entries.push({ plugin: m.id, name, hot: true, param }) // server tools are never deferred
    }
    for (const n of m.outbound) outbound.add(n)
    for (const n of m.untrusted ?? []) untrusted.add(n)
  }
  // Stable order: plugin id, then tool name.
  entries.sort((a, b) => (a.plugin < b.plugin ? -1 : a.plugin > b.plugin ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  const mode = ctx.settings.get().loop.toolSearch
  const anth = !o.provider || o.provider === 'anthropic'
  const search = anth && (mode === 'on' || (mode === 'auto' && entries.length > TOOL_SEARCH_THRESHOLD))
  const isDeferred = (e: Entry) => anth && (search || (mode !== 'off' && !!e.def?.inputSchema)) && !e.hot && !!e.def // raw-schema (third-party) tools are always deferred
  const eager = entries.filter((e) => !isDeferred(e))
  const lazy = entries.filter(isDeferred)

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
      ...(isDeferred(e) ? { defer_loading: true } : {}),
    } as ToolParam)

  const params: ToolParam[] = [
    ...(lazy.length ? [{ type: 'tool_search_tool_bm25_20251119', name: TOOL_SEARCH_NAME } as ToolParam] : []),
    ...eager.map(toParam),
    ...lazy.map(toParam),
  ]
  // L1: cache breakpoint on the last always-loaded tool (deferred definitions are not part of the cached prefix).
  const last = params.length - lazy.length - 1
  if (anth && last >= 0) params[last] = { ...params[last], cache_control: { type: 'ephemeral' } } as ToolParam

  return {
    defs: [...eager, ...lazy].flatMap((e) => (e.def ? [e.def] : [])),
    params,
    owner: new Map(entries.map((e) => [e.name, e.plugin])),
    outbound, untrusted, deferred: lazy.length,
  }
}

/** The persona system blocks for a Bot: instructions, skills index, not-connected index. */
export function buildSystem(ctx: Ctx, agent: Agent, snap: Snapshot) {
  const skills = (agent.skills ?? []).flatMap((n) => {
    const s = ctx.skills.verified(n)
    return s && ctx.plugins.skillOk(s) ? [{ name: s.name, description: s.description }] : []
  })
  const mods = ctx.plugins.list()
  const owners = new Set(snap.owner.values())
  const active = new Set(ctx.plugins.activeFor(agent).map((m) => m.id))
  return systemBlocks(agent, {
    // A tool-less plugin that opts in with `suggestable: true` (a package) speaks whenever the Bot has it.
    guides: mods.flatMap((m) => (m.guide && (owners.has(m.id) || (m.suggestable === true && !m.tools.length && active.has(m.id))) ? [m.guide] : [])),
    context: mods.flatMap((m) => {
      if (!owners.has(m.id)) return []
      try { return m.context?.(ctx, agent, (t) => snap.owner.has(t)) ?? [] } catch (e) { console.error(`[plugin ${m.id}] context failed: ${errMsg(e)}`); return [] }
    }),
    skills,
    notEnabled: ctx.plugins.notEnabled(agent),
  })
}
