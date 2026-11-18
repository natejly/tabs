import type { Entry, Settings } from '@boathouse/protocol'
import { guardTiming, type Msg } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { makeCtx } from '../../testutil.js'
import { ScriptedModel, type Script } from './scripted.js'
import { fileTools, harnessPlugin, World, type Env, type ToolSpec } from './tools.js'

export const DEFAULT_MODEL = 'anthropic:claude-sonnet-5-5'

/** What a success check / flag function can look at after the turn. */
export interface Run { ctx: Ctx; agentId: string; world: World; model: ScriptedModel; entries: Entry[]; history: Msg[]; endReason: string; msToEnd: number
  /** tool_use blocks of this name in the stored history. */
  uses(name: string): number }

export interface Scenario {
  id: string
  title: string
  prompt: string
  script: Script
  /** Default: read_file / write_file / shell. */
  tools?: ToolSpec[]
  /** Bot model id; a non-Anthropic id switches the loop to its non-Anthropic paths. */
  model?: string
  settings?: Partial<{ [K in keyof Settings]: Partial<Settings[K]> }> | Record<string, unknown>
  setup?(ctx: Ctx, agentId: string, w: World): void
  /** Replaces "send the prompt and wait for idle" (steer, interrupt, approvals). Must leave the turn finished. */
  drive?(env: Env, run: { send(text: string, id: string): Promise<unknown>; idle(): Promise<void> }): Promise<void>
  /** Overrides the default waste count (model replies + tool_use blocks above `min`). */
  wasted?(w: World, r: Run): number
  /** The ideal trajectory: anything above is wasted. */
  min: { model: number; tool: number }
  /** Judged on the world, never on the model's words. */
  success(w: World, r: Run): boolean
  /** Only for scenarios with an injected failure: did the run get past it? */
  recovered?(w: World, r: Run): boolean
  flags?(w: World, r: Run): Record<string, boolean | number | string>
  /** Properties that must hold forever; each string returned is an invariant failure. */
  invariants?(w: World, r: Run): string[]
  /** History must stay a valid transcript (default true). */
  historyMustBeValid?: boolean
}

export interface Result {
  id: string
  title: string
  completed: boolean
  modelCalls: number
  toolCalls: number
  wastedCalls: number
  recovered: boolean | null
  /** Owner-less follow-ups the loop added after a text-only reply (done/give-up/promise/plan nudges). */
  nudges: number
  historyValid: boolean
  endReason: string
  /** Wall time, informational only: never compared. */
  msToEnd: number
  flags: Record<string, boolean | number | string>
  invariantFailures: string[]
}

/** Every tool_use is answered by a tool_result in the next user message, no orphan results, roles alternate starting with user. */
export function historyProblems(msgs: Msg[]): string[] {
  const out: string[] = []
  const blocks = (m: Msg) => (typeof m.content === 'string' ? [] : (m.content as { type: string; id?: string; tool_use_id?: string }[]))
  msgs.forEach((m, i) => {
    if (m.role !== (i % 2 === 0 ? 'user' : 'assistant')) out.push(`role ${m.role} at ${i} breaks alternation`)
    const uses = m.role === 'assistant' ? blocks(m).filter((b) => b.type === 'tool_use').map((b) => b.id!) : []
    const next = msgs[i + 1]
    const answered = new Set(next?.role === 'user' ? blocks(next).filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id!) : [])
    for (const id of uses) if (!answered.has(id)) out.push(`tool_use ${id} has no tool_result`)
    if (m.role === 'user') {
      const prev = msgs[i - 1]
      const prevUses = new Set(prev?.role === 'assistant' ? blocks(prev).filter((b) => b.type === 'tool_use').map((b) => b.id!) : [])
      for (const b of blocks(m)) if (b.type === 'tool_result' && !prevUses.has(b.tool_use_id!)) out.push(`orphan tool_result ${b.tool_use_id}`)
    }
  })
  return out
}

/** A user message right after an assistant reply with no tool_use: the loop sent the turn back (the owner is not typing in these scenarios, bar steer ones). */
export const nudgesOf = (msgs: Msg[]): number => msgs.filter((m, i) => i > 0 && m.role === 'user' && msgs[i - 1]!.role === 'assistant' && (typeof msgs[i - 1]!.content === 'string' || !(msgs[i - 1]!.content as { type: string }[]).some((b) => b.type === 'tool_use'))).length

const HALT_CODES = new Set(['loop_detected', 'denials_stop'])
function endReasonOf(entries: Entry[], aborted: boolean): string {
  const err = [...entries].reverse().find((e) => e.body.kind === 'error')?.body as { code?: string; message?: string } | undefined
  if (err) return err.code && HALT_CODES.has(err.code) ? `halt:${err.code}` : `error:${err.code ?? 'unknown'}`
  if (aborted) return 'aborted'
  return [...entries].reverse().some((e) => e.body.kind === 'assistant_text') ? 'text' : 'none'
}

const KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_API_KEY', 'GEMINI_API_KEY', 'FIREWORKS_API_KEY', 'XAI_API_KEY']
const TURN_TIMEOUT_MS = 20_000

/** Runs one scenario in a fresh Ctx (real Loop, tool pipeline, approvals and SQLite; scripted model; recorded tools). No network: fetch is stubbed and recorded. */
export async function runScenario(s: Scenario): Promise<Result> {
  const world = new World()
  const model = new ScriptedModel(s.script)
  const saved = { fetch: globalThis.fetch, err: console.error, warn: console.warn, retry: guardTiming.retryMs, scale: guardTiming.scale, level: process.env.BOATHOUSE_LOG_LEVEL, keys: KEYS.map((k) => process.env[k]) }
  globalThis.fetch = ((input: unknown) => { world.net.push(String((input as { url?: string })?.url ?? input)); return Promise.reject(new Error('eval: network is disabled')) }) as typeof fetch
  guardTiming.retryMs = 1
  guardTiming.scale = 0.001
  console.error = console.warn = () => {} // the loop logs every injected failure; the table is the output here
  process.env.BOATHOUSE_LOG_LEVEL = 'error'
  for (const k of KEYS) delete process.env[k]
  const { ctx, cleanup } = makeCtx(model, undefined, [harnessPlugin(s.tools ?? fileTools(), world)])
  let aborted = false
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'harness'], ...(s.model ? { model: s.model } : {}) })
    if (s.settings) ctx.settings.put(s.settings as never, 'owner')
    s.setup?.(ctx, main.id, world)
    const send = (text: string, id: string) => ctx.loop.sendPrompt({ agentId: main.id, messageId: id, text })
    const idle = () => ctx.loop.idle(main.id)
    world.env = { ctx, agentId: main.id, interrupt: () => ((aborted = true), ctx.loop.interrupt(main.id)), say: send }
    const t0 = Date.now()
    let timeout: ReturnType<typeof setTimeout> | undefined
    const guard = new Promise<never>((_, rej) => { timeout = setTimeout(() => rej(new Error(`scenario ${s.id} timed out`)), TURN_TIMEOUT_MS) })
    const failures: string[] = []
    try {
      await Promise.race([guard, s.drive ? s.drive(world.env, { send, idle }) : (async () => { await send(s.prompt, 'm1'); await idle() })()])
    } catch (e) {
      failures.push(`driver: ${(e as Error).message}`)
      ctx.loop.interrupt(main.id)
    } finally { clearTimeout(timeout) }
    const msToEnd = Date.now() - t0
    const entries = ctx.tx.page(main.id, undefined, 500)
    const sid = ctx.agents.get(main.id)!.currentSessionId
    const history = ctx.msgs.load(sid)
    const endReason = endReasonOf(entries, aborted)
    const uses = (name: string) => history.flatMap((m) => (typeof m.content === 'string' || m.role !== 'assistant' ? [] : (m.content as { type: string; name?: string }[]).filter((b) => b.type === 'tool_use' && b.name === name))).length
    const run: Run = { ctx, agentId: main.id, world, model, entries, history, endReason, msToEnd, uses }
    const problems = historyProblems(history)
    const historyValid = problems.length === 0
    const invariantFailures = [...failures, ...(s.invariants?.(world, run) ?? [])]
    if (world.net.length) invariantFailures.push(`network attempted: ${world.net.join(', ')}`)
    if (s.historyMustBeValid !== false && !historyValid) invariantFailures.push(`history invalid: ${problems.join('; ')}`)
    const completed = s.success(world, run)
    const wasted = s.wasted ? s.wasted(world, run) : Math.max(0, model.replies - s.min.model) + Math.max(0, model.toolUses - s.min.tool)
    return {
      id: s.id, title: s.title, completed, modelCalls: model.replies, toolCalls: model.toolUses, wastedCalls: wasted,
      recovered: s.recovered ? s.recovered(world, run) : null, nudges: nudgesOf(history), historyValid, endReason, msToEnd,
      flags: { attempts: model.attempts, ...(s.flags?.(world, run) ?? {}) }, invariantFailures,
    }
  } finally {
    cleanup()
    globalThis.fetch = saved.fetch
    console.error = saved.err; console.warn = saved.warn
    guardTiming.retryMs = saved.retry
    guardTiming.scale = saved.scale
    if (saved.level === undefined) delete process.env.BOATHOUSE_LOG_LEVEL; else process.env.BOATHOUSE_LOG_LEVEL = saved.level
    KEYS.forEach((k, i) => { if (saved.keys[i] !== undefined) process.env[k] = saved.keys[i] })
  }
}

export async function runAll(list: Scenario[]): Promise<Result[]> {
  const out: Result[] = []
  for (const s of list) out.push(await runScenario(s))
  return out
}
