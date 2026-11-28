import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { TERMINAL_TOOLS, TOOL_SEARCH_THRESHOLD } from '../../snapshot.js'
import { rank } from '../../toolsearch.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { uid } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { hostAvailable } from './host.js'
import { LIMITS, runCode, type Bridge } from './run.js'
import { targetOf } from './sandbox.js'

const NAME = 'execute'

interface Avail { name: string; def: ToolDef; hot: boolean }
const TERMINAL = new Set<string>(TERMINAL_TOOLS)
/** The tools code may call. A child without `grant` gets no terminal tools; `grant` is the only set. */
export function callable(ctx: Ctx, agent: Agent, isChild = false, grant?: readonly string[]): Avail[] {
  const allow = grant ? new Set(grant.flatMap((t) => (t === 'terminal' ? [...TERMINAL_TOOLS] : [t]))) : undefined
  const out: Avail[] = []
  for (const m of ctx.plugins.activeFor(agent)) {
    if (!Array.isArray(m.tools)) continue
    if (isChild && (m.id === 'agents' || (m.childExcluded && !grant))) continue // same as buildSnapshot
    for (const def of m.tools) {
      if (def.name === NAME || m.outbound.includes(def.name) || (isChild && def.parentOnly) || def.when?.(ctx, agent) === false || ctx.plugins.policy(m.id, def.name) === 'block') continue
      if (allow ? !allow.has(def.name) : isChild && TERMINAL.has(def.name)) continue
      out.push({ name: def.name, def, hot: m.hot.includes(def.name) })
    }
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1))
}

const firstSentence = (s: string, n: number): string => {
  const one = s.split(/(?<=[.!?])\s/)[0]!.replace(/\s+/g, ' ')
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}
/** JSON schema -> compact TypeScript type. */
export function tsType(sch: unknown, depth = 0): string {
  const s = (sch && typeof sch === 'object' ? sch : {}) as { type?: string; enum?: unknown[]; items?: unknown; properties?: Record<string, unknown>; required?: string[] }
  if (Array.isArray(s.enum) && s.enum.length) return s.enum.map((v) => JSON.stringify(v)).join('|')
  if (s.type === 'string') return 'string'
  if (s.type === 'number' || s.type === 'integer') return 'number'
  if (s.type === 'boolean') return 'boolean'
  if (s.type === 'array') return `${tsType(s.items, depth + 1).replace(/^(.*\|.*)$/, '($1)')}[]`
  if (s.type === 'object' || s.properties) {
    if (depth >= 3 || !s.properties) return 'object'
    return `{${Object.entries(s.properties).map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}${s.required?.includes(k) ? '' : '?'}: ${tsType(v, depth + 1)}`).join(', ')}}`
  }
  return 'any'
}
export const stubOf = (d: ToolDef): string => {
  const sch = d.inputSchema ?? { type: 'object', properties: d.properties, required: d.required }
  return `${d.name}(${tsType(sch)}): Promise<string>`
}

const STUB_BUDGET = 1800 // ponytail: stubs past this are tools.search; raise if code mode misses hot signatures
const BASE = `Run TypeScript/JavaScript in a locked-down sandbox (Deno: no network, files, processes or env) that calls your tools as async functions: \`const r = await tools.gmail_search({...})\` resolves to the tool's text. \`return\` a value and/or console.log.
Use it for 3 or more dependent tool calls, a fan-out over many items (Promise.all), or filtering big results so only the answer reaches you. For one or two calls, call the tool directly.
Code calls get the same approvals, audit and secret handling as normal calls. Outbound tools (send, publish) cannot be called from code. Limits: ${LIMITS.timeoutMs / 1000} s of run time, ${LIMITS.maxCalls} tool calls, ${LIMITS.maxOutput / 1000} KB of output. No import statements.
tools.list() returns [{name, description}] and tools.search(query) returns the best matches with their signatures, including tools not shown below.
A failed tool call does not throw: it resolves to a string starting with "ERROR: ".`

function describe(ctx: Ctx, agent: Agent): string {
  // Conditional tools that are not hot appear and disappear. Leave them out of this description, including the "N more" count, or the cached prefix moves.
  const all = callable(ctx, agent).filter((a) => a.hot || !a.def.when)
  const shown = all.filter((a) => all.length <= TOOL_SEARCH_THRESHOLD || a.hot)
  let used = 0
  const lines: string[] = []
  for (const a of shown) {
    const l = `${stubOf(a.def)} // ${firstSentence(a.def.description, 40)}`
    if (used + l.length > STUB_BUDGET) break
    used += l.length
    lines.push(l)
  }
  const more = all.length - lines.length
  return `${BASE}\n\ndeclare const tools: {\n${lines.map((l) => `  ${l}`).join('\n')}\n}${more > 0 ? `\n// ${more} more tools: tools.search("what you need")` : ''}`
}

/** The bridge for one run: every call goes through the loop's own tool pipeline (`callTool`). */
function bridgeFor(ctx: Ctx, agent: Agent, isChild: boolean, callTool: NonNullable<import('../../tools/types.js').ToolCtx['callTool']>, grant?: readonly string[]): Bridge {
  const avail = () => callable(ctx, agent, isChild, grant)
  return {
    async call(name, input) {
      if (!avail().some((a) => a.name === name)) {
        const outbound = ctx.plugins.activeFor(agent).some((m) => m.outbound.includes(name))
        throw new Error(outbound ? `${name} sends or publishes, so it cannot be called from code. Ask the Bot to call it directly.` : `Unknown tool "${name}". Use tools.search("...") to find the right name.`)
      }
      const r = await callTool(name, input)
      if (r.isError) throw new Error(r.text)
      return r.text
    },
    meta(which, q) {
      const a = avail()
      if (which === 'list') return JSON.stringify(a.map((x) => ({ name: x.name, description: firstSentence(x.def.description, 100) })))
      const hits = rank(a.map((x) => ({ name: x.name, description: x.def.description })), q ?? '', 8)
      return JSON.stringify(hits.map((h) => ({ name: h.name, description: firstSentence(h.description, 140), signature: stubOf(a.find((x) => x.name === h.name)!.def) })))
    },
  }
}

const execute: ToolDef = {
  name: NAME,
  description: BASE,
  describe,
  callsTools: true,
  when: (ctx) => ctx.settings.get().loop.codeMode,
  whenNot: 'Code mode is turned off in ' + SETTINGS_PATHS.agentLoop,
  properties: {
    code: S('TypeScript/JavaScript body (runs inside an async function: use await, return a value). No imports.'),
    description: S('One line: what this code does'),
  },
  required: ['code', 'description'],
  present: async (_ctx, i) => ({
    title: 'Run a script?',
    summary: String(i.description ?? ''),
    fields: [{ label: 'Code', value: String(i.code ?? '') }], // a block field: the card shows the first lines and expands
  }),
  summary: (i) => `Run code: ${String(i.description ?? '').slice(0, 160)}`,
  detail: (i) => String(i.code ?? ''),
  async run(i, c) {
    const code = str(i.code, 'code')
    str(i.description, 'description')
    if (!c.callTool) throw new Error('Code mode can only run inside a Bot turn')
    return runCode({ target: targetOf(c.ctx, c.t.agent), agentId: c.t.agent.id, code, bridge: bridgeFor(c.ctx, c.t.agent, c.isChild, c.callTool, c.grant), signal: c.signal, tail: c.tail, runId: uid().replace(/[^a-z0-9]/gi, '').slice(0, 16) })
  },
}

const code: PluginManifest = {
  id: 'code',
  name: 'Code mode',
  icon: 'code',
  version: '1.0.0',
  description: 'Run TypeScript that calls your tools in one step',
  tools: [execute],
  hot: [NAME],
  outbound: [],
  defaultEnabled: true,
  coreSection: 'Code', // listed under Core in Settings; keeps its own per-Bot switch
  // Runs on This Mac by default (any Bot, no computer needed). Elsewhere only a ready sandbox slot (a Bot's computer, chosen per Bot) can run it: no way to run, no execute. Not `consumes`: that would pull the sandbox provider's own tools into Bots that turned it off.
  status: (ctx) => {
    if (hostAvailable()) return { state: 'ready' }
    const st = ctx.slots.status('sandbox')
    return st.state === 'ready' ? { state: 'ready' } : { state: 'needs_connection', hint: `Code mode runs on a Mac, or in the Bot's computer, which is not ready${st.state === 'needs_connection' && st.hint ? `: ${st.hint.replace(/[.\s]+$/, '')}` : ''}.` }
  },
  // Its Deno runs live only inside a turn and die with that turn's abort signal, which Stop all aborts; nothing else to stop.
  halt: () => 0,
  // Once: every Bot gets Code mode (it runs on This Mac, independent of Bot computers). The old flag came from a migration that skipped Bots without a computer, so this one has its own flag and gives those Bots Code back. After it, an owner who turns it off stays off.
  migrate: (ctx) => {
    if (kvGet(ctx.db, 'code.on_for_all')) return
    for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('code')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'code'] })
    kvSet(ctx.db, 'code.on_for_all', '1')
    kvSet(ctx.db, 'code.plugin_given', '1')
  },
}
export default code
