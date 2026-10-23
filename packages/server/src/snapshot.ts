import type { Agent } from '@grokbot/protocol'
import type { ToolParam } from './claude.js'
import type { Ctx } from './ctx.js'
import { serverToolName } from './plugins/types.js'
import { systemBlocks } from './prompt.js'
import { errMsg } from './util.js'
import type { ToolDef } from './tools/types.js'

/** Recursion is never granted to a child, even if the orchestrator names `task`. */
const CHILD_NEVER = new Set(['agents'])
/** Default child pool (when the orchestrator omits `tools`): no owner's Mac, no schedules. */
const CHILD_DEFAULT_EXCLUDED = new Set(['mac', 'routines'])
/** Shell/terminal tools. A subagent gets these only when the orchestrator grants `terminal` or names them. */
export const TERMINAL_TOOLS = [
  'box_shell',
  'host_shell',
  'host_session_start',
  'host_session_send',
  'host_session_read',
  'host_session_stop',
] as const
const TERMINAL = new Set<string>(TERMINAL_TOOLS)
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
  /** Restrict to these tool names (heartbeat, subagent allowlist). */
  only?: string[]
}

/** Tool names a subagent of `agent` may use. `granted` undefined = default (no terminal); `[]` = none. `terminal` expands to shell tools. */
export function childToolNames(ctx: Ctx, agent: Agent, granted?: string[]): string[] {
  if (granted === undefined) return [...buildSnapshot(ctx, agent, { child: true }).owner.keys()]
  const only = granted.flatMap((t) => (t === 'terminal' ? [...TERMINAL_TOOLS] : [t]))
  return [...buildSnapshot(ctx, agent, { child: true, only }).owner.keys()]
}

interface Entry { plugin: string; name: string; hot: boolean; def?: ToolDef; param?: ToolParam }

export function buildSnapshot(ctx: Ctx, agent: Agent, o: SnapshotOpts = {}): Snapshot {
  const entries: Entry[] = []
  const hostFirst = ctx.settings.get().taskLocation === 'host' // preferred-location tools stay loaded, not deferred
  const outbound = new Set<string>()
  const untrusted = new Set<string>()
  for (const m of ctx.plugins.activeFor(agent)) {
    if (o.child && CHILD_NEVER.has(m.id)) continue
    if (o.child && !o.only && CHILD_DEFAULT_EXCLUDED.has(m.id)) continue
    const take = (name: string) => {
      if (o.only) return o.only.includes(name)
      if (o.child && TERMINAL.has(name)) return false
      return true
    }
    for (const def of m.tools) {
      if ((o.child && def.parentOnly) || !take(def.name)) continue
      entries.push({ plugin: m.id, name: def.name, hot: m.hot.includes(def.name) || (hostFirst && def.name.startsWith('host_')), def })
    }
    for (const param of m.serverTools ?? []) {
      const name = serverToolName(param)
      if (take(name)) entries.push({ plugin: m.id, name, hot: true, param }) // server tools are never deferred
    }
    for (const n of m.outbound) outbound.add(n)
    for (const n of m.untrusted ?? []) untrusted.add(n)
  }
  // Stable order: plugin id, then tool name.
  entries.sort((a, b) => (a.plugin < b.plugin ? -1 : a.plugin > b.plugin ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  const mode = ctx.settings.get().loop.toolSearch
  const search = mode === 'on' || (mode === 'auto' && entries.length > TOOL_SEARCH_THRESHOLD)
  const isDeferred = (e: Entry) => search && !e.hot && !!e.def
  const eager = entries.filter((e) => !isDeferred(e))
  const lazy = entries.filter(isDeferred)

  // Strict only on the first MAX_STRICT_TOOLS eager client tools (snapshot order); deferred tools never.
  const strictSet = new Set(eager.filter((e) => e.def).slice(0, MAX_STRICT_TOOLS))
  const toParam = (e: Entry): ToolParam =>
    e.param ??
    ({
      name: e.def!.name,
      description: e.def!.description,
      ...(strictSet.has(e) ? { strict: true } : {}),
      input_schema: { type: 'object', properties: e.def!.properties, required: e.def!.required, additionalProperties: false },
      ...(isDeferred(e) ? { defer_loading: true } : {}),
    } as ToolParam)

  const params: ToolParam[] = [
    ...(lazy.length ? [{ type: 'tool_search_tool_bm25_20251119', name: TOOL_SEARCH_NAME } as ToolParam] : []),
    ...eager.map(toParam),
    ...lazy.map(toParam),
  ]
  // L1: cache breakpoint on the last always-loaded tool (deferred definitions are not part of the cached prefix).
  const last = params.length - lazy.length - 1
  if (last >= 0) params[last] = { ...params[last], cache_control: { type: 'ephemeral' } } as ToolParam

  return {
    defs: [...eager, ...lazy].flatMap((e) => (e.def ? [e.def] : [])),
    params,
    owner: new Map(entries.map((e) => [e.name, e.plugin])),
    outbound, untrusted, deferred: lazy.length,
  }
}

/** The persona system blocks for a Bot: instructions, global instructions, skills index, not-connected index. */
export function buildSystem(ctx: Ctx, agent: Agent, snap: Snapshot) {
  const skills = (agent.skills ?? []).flatMap((n) => {
    const s = ctx.skills.verified(n)
    return s ? [{ name: s.name, description: s.description }] : []
  })
  const mods = ctx.plugins.list()
  const owners = new Set(snap.owner.values())
  return systemBlocks(agent, {
    guides: mods.flatMap((m) => (m.guide && owners.has(m.id) ? [m.guide] : [])),
    context: mods.flatMap((m) => {
      if (!owners.has(m.id)) return []
      try { return m.context?.(ctx, agent, (t) => snap.owner.has(t)) ?? [] } catch (e) { console.error(`[plugin ${m.id}] context failed: ${errMsg(e)}`); return [] }
    }),
    taskLocation: ctx.settings.get().taskLocation,
    globalInstructions: ctx.settings.get().loop.globalInstructions,
    skills,
    notEnabled: ctx.plugins.notEnabled(agent),
  })
}
