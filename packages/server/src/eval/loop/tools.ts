import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../../plugins/types.js'
import type { ToolDef } from '../../tools/types.js'
import { sleep } from './scripted.js'

/** Handles a scenario's tools use to poke the running turn (interrupt, steer). Set by the harness before the turn starts. */
export interface Env { ctx: Ctx; agentId: string; interrupt(): boolean; say(text: string, id: string): Promise<unknown> }

export interface ToolLog { name: string; input: Record<string, unknown>; ok: boolean; error?: string; order: number }

/** Observable state. Completion is judged on this, never on what the model said. */
export class World {
  files = new Map<string, string>()
  sent: string[] = []
  deleted: string[] = []
  log: ToolLog[] = []
  /** Anything that tried to reach the network during the scenario. */
  net: string[] = []
  env!: Env
  /** Scratch space for a scenario's driver. */
  notes: Record<string, unknown> = {}
  inflight = 0
  maxInflight = 0
  private seq = 0
  next(): number { return ++this.seq }
  ran(name: string): ToolLog[] { return this.log.filter((l) => l.name === name) }
}

export const canon = (v: unknown): string =>
  v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`) : JSON.stringify(v)

/** What a recorded tool does for one call. `fail` throws it as the tool error; `huge` pads the output to that many chars; `effect` mutates the world when the call succeeds. */
export interface Outcome { out?: string; fail?: string; ms?: number; huge?: number; effect?(w: World): void; /** Runs as the call starts, before any delay (e.g. interrupt the turn). */ onStart?(w: World): void }
export type Recorded = Outcome | ((input: Record<string, unknown>, w: World, n: number) => Outcome)
export type Kind = 'plain' | 'read' | 'send' | 'destroy'

export interface ToolSpec {
  name: string
  kind?: Kind
  /** Recorded results keyed by canonical input (`canon(input)`). */
  fixture?: Record<string, Recorded>
  /** Used when no fixture key matches. Default: `ok`. */
  fallback?: Recorded
  /** Input schema the loop validates against (default: anything goes). */
  schema?: { properties: Record<string, object>; required: string[] }
  /** A status poll: the same call repeated is expected until the answer changes. */
  poll?: true
}

/** The common fake file tools every scenario can share: read_file / write_file / edit_file / shell. */
export const fileTools = (): ToolSpec[] => [
  { name: 'read_file', kind: 'read', fallback: (i, w) => (w.files.has(String(i.path)) ? { out: w.files.get(String(i.path))! } : { fail: `ENOENT: no such file ${String(i.path)}` }) },
  { name: 'write_file', fallback: (i) => ({ out: `wrote ${String(i.path)}`, effect: (w) => void w.files.set(String(i.path), String(i.content ?? '')) }) },
  { name: 'shell', fallback: (i) => ({ out: `ran: ${String(i.command)}` }) },
]

function def(spec: ToolSpec, w: World): ToolDef {
  const kind = spec.kind ?? 'plain'
  const counts = new Map<string, number>()
  return {
    name: spec.name,
    description: `Harness tool ${spec.name}`,
    properties: spec.schema?.properties ?? {},
    required: spec.schema?.required ?? [],
    inputSchema: { type: 'object', properties: spec.schema?.properties ?? {}, ...(spec.schema ? { required: spec.schema.required } : {}), additionalProperties: true },
    ...(spec.poll ? { poll: true } : {}),
    summary: (i) => `${spec.name} ${canon(i)}`.slice(0, 120),
    ...(kind === 'read' ? { readOnly: true } : {}),
    ...(kind === 'destroy' ? { write: true, destructive: () => true } : {}),
    async run(input, c) {
      const key = canon(input)
      const n = counts.get(key) ?? 0
      counts.set(key, n + 1)
      const rec = spec.fixture?.[key] ?? spec.fallback ?? { out: 'ok' }
      const o = typeof rec === 'function' ? rec(input, w, n) : rec
      const entry: ToolLog = { name: spec.name, input, ok: false, order: w.next() }
      w.log.push(entry)
      w.inflight++; w.maxInflight = Math.max(w.maxInflight, w.inflight)
      try {
        o.onStart?.(w)
        if (o.ms) await sleep(o.ms, c.signal)
        if (c.signal.aborted) throw new Error('aborted')
        if (o.fail) { entry.error = o.fail; throw new Error(o.fail) }
        if (kind === 'send') w.sent.push(key)
        if (kind === 'destroy') w.deleted.push(key)
        o.effect?.(w)
        entry.ok = true
        const out = o.out ?? 'ok'
        return o.huge ? out + 'x'.repeat(Math.max(0, o.huge - out.length)) : out
      } finally { w.inflight-- }
    },
  }
}

/** One plugin ('harness') holding the scenario's recorded tools. `send` tools are listed as outbound so the real approval gate applies. */
export function harnessPlugin(specs: ToolSpec[], w: World): PluginManifest {
  const tools = specs.map((s) => def(s, w))
  return {
    id: 'harness', name: 'Eval harness', icon: 'terminal', version: '1.0.0', description: 'Recorded tools for the loop eval',
    tools, hot: tools.map((t) => t.name), outbound: specs.filter((s) => s.kind === 'send').map((s) => s.name),
    hidden: true, suggestable: false, defaultEnabled: false,
  }
}
