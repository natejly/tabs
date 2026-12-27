// Test helper (not a test file): a scripted stand-in for the SDK's query().
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { TEST_BIN, TEST_HOME } from '../codex-cli/cli.js'
import { env as runnerEnv, timing } from './runner.js'
import { DEFAULT_CONFIG, saveConfig, type Rec } from './store.js'

export type Step = SDKMessage | { wait: Promise<void> } | { stderr: string } | { throw: Error } | { end: true }

export class Gate {
  promise: Promise<void>
  open!: () => void
  constructor() { this.promise = new Promise((r) => (this.open = r)) }
}

export class FakeQuery {
  pushed: SDKUserMessage[] = []
  closed = false
  interrupts = 0
  /** Whether a named running call moves to the background (a steer asks per call): off unless a test is about that. */
  moves = false
  models: (string | undefined)[] = []
  flags: unknown[] = []
  /** Every other control call the runner made: [method, args]. */
  calls: [string, unknown[]][] = []
  private c = (name: string, ret?: unknown) => async (...a: unknown[]) => { this.calls.push([name, a]); return ret }
  /** What the real CLI does with a `next` user message: it waits in the CLI's own queue until a tool result of the running turn carries it (then the CLI echoes it back, isReplay), or until the turn's result, after which the next turn takes it (init, then the echo). */
  private queue: SDKUserMessage[] = []
  private echo = (m: SDKUserMessage): SDKMessage => ({ ...base, type: 'user', message: m.message, parent_tool_use_id: null, isReplay: true, ...(m.uuid ? { uuid: m.uuid } : {}) }) as unknown as SDKMessage
  private onClose!: () => void
  private closedP = new Promise<void>((r) => (this.onClose = r))
  constructor(public prompt: AsyncIterable<SDKUserMessage>, public options: Options, private script: Step[]) {
    void (async () => { for await (const m of prompt) { this.pushed.push(m); if (m.priority === 'next') this.queue.push(m) } })()
    options.abortController?.signal.addEventListener('abort', () => this.close())
  }
  close(): void { this.closed = true; this.onClose() }
  interrupt = async (): Promise<undefined> => { this.interrupts++; return undefined }
  /** The CLI's `cancel_async_message`: true only while the message still waits in its queue (an echoed one was taken). */
  cancelAsyncMessage = async (uuid: string): Promise<boolean> => { const i = this.queue.findIndex((m) => m.uuid === uuid); if (i < 0) return false; this.queue.splice(i, 1); return true }
  setModel = async (m?: string): Promise<void> => { this.models.push(m) }
  applyFlagSettings = async (f: unknown): Promise<void> => { this.flags.push(f) }
  async *run(): AsyncGenerator<SDKMessage, void> {
    for (const st of this.script) {
      if ('wait' in st) await Promise.race([st.wait, this.closedP])
      else if ('stderr' in st) this.options.stderr?.(st.stderr)
      else if ('throw' in st) throw st.throw
      else if ('end' in st) return
      else {
        yield st
        const t = (st as { type?: string }).type
        const carries = t === 'user' && Array.isArray((st as { message: { content: unknown } }).message.content) && ((st as { message: { content: { type?: string }[] } }).message.content).some((b) => b.type === 'tool_result') && !(st as { parent_tool_use_id?: unknown }).parent_tool_use_id
        if (carries) while (this.queue.length) yield this.echo(this.queue.shift()!)
        else if (t === 'result' && this.queue.length) { yield init((st as { session_id?: string }).session_id); while (this.queue.length) yield this.echo(this.queue.shift()!) }
      }
      if (this.closed) return
    }
    await this.closedP // a streaming session stays open until closed
  }
  asQuery() {
    const g = this.run()
    const c = this.c
    return Object.assign(g, { interrupt: this.interrupt, cancelAsyncMessage: this.cancelAsyncMessage, setModel: this.setModel, applyFlagSettings: this.applyFlagSettings, close: () => this.close(),
      setPermissionMode: c('setPermissionMode'), setMaxThinkingTokens: c('setMaxThinkingTokens'), backgroundTasks: async (id?: string) => { this.calls.push(['backgroundTasks', [id]]); return id === undefined || this.moves }, stopTask: c('stopTask'), toggleMcpServer: c('toggleMcpServer'), reconnectMcpServer: c('reconnectMcpServer'), reloadPlugins: c('reloadPlugins', {}),
      supportedModels: c('supportedModels', CAPS.models), supportedCommands: c('supportedCommands', CAPS.commands), supportedAgents: c('supportedAgents', CAPS.agents), mcpServerStatus: c('mcpServerStatus', CAPS.mcp),
      getContextUsage: async (...a: unknown[]) => { this.calls.push(['getContextUsage', a]); if (fakeCtx.fail) throw new Error('closed'); return { percentage: 42, totalTokens: 84_000, maxTokens: 200_000, categories: [{ name: 'System prompt', tokens: 4_000, color: 'x', kind: 'used' }, { name: 'Messages', tokens: 80_000, color: 'x', kind: 'used' }, { name: 'Free space', tokens: 116_000, color: 'x', kind: 'free' }] } }, initializationResult: c('initializationResult', { commands: CAPS.commands, models: CAPS.models, agents: CAPS.agents, output_style: 'default', available_output_styles: ['default', 'Explanatory'], claude_code_version: '2.1.307' }) })
  }
}

/** What the fake Claude Code says it offers (discovery answers). */
/** Tests: make getContextUsage fail (a closed query), so the context comes from the stream's own usage. */
export const fakeCtx = { fail: false }
export const CAPS = { models: [{ value: 'default', displayName: 'Default', description: 'Recommended' }, { value: 'opus', displayName: 'Opus', description: 'Most capable', supportedEffortLevels: ['low', 'high', 'max'] }], commands: [{ name: 'compact', description: 'Compact the conversation', argumentHint: '' }, { name: 'context', description: 'Show context usage', argumentHint: '' }, { name: 'init', description: 'Initialize a CLAUDE.md file', argumentHint: '' }, { name: 'code-review', description: 'Review the changes', argumentHint: '[focus]' }, { name: 'simplify', description: 'Simplify the code (skill)', argumentHint: '' }], agents: [{ name: 'reviewer', description: 'Reviews diffs' }], mcp: [{ name: 'github', status: 'connected', scope: 'user' }] }

/** Swap the runner's SDK seam. Each query() takes the next script; `fakes` records what was created. */
export function installFake(scripts: Step[][]): { fakes: FakeQuery[]; reports: { id: string; what: string }[]; restore(): void } {
  const orig = runnerEnv.query, origReport = runnerEnv.report, origCli = runnerEnv.resolveCli
  const fakes: FakeQuery[] = []
  const reports: { id: string; what: string }[] = []
  runnerEnv.resolveCli = () => undefined
  runnerEnv.report = (_c, s, what) => void reports.push({ id: s.id, what })
  runnerEnv.query = ((p: { prompt: AsyncIterable<SDKUserMessage>; options?: Options }) => {
    const f = new FakeQuery(p.prompt, p.options ?? {}, scripts.shift() ?? [])
    fakes.push(f)
    return f.asQuery()
  }) as never
  return { fakes, reports, restore: () => void (runnerEnv.query = orig, runnerEnv.report = origReport, runnerEnv.resolveCli = origCli) }
}

/** Codex for a test: the scripted fake CLI in a temp home (or, with `missing`, none at all), whatever this computer has installed or signed in to. Returns the undo. */
export function fakeCodex(o: { missing?: boolean } = {}): () => void {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-codex-'))
  const vars: Record<string, string> = { [TEST_BIN]: o.missing ? path.join(home, 'codex') : path.join(import.meta.dirname, '../codex-cli/fakecodex.mjs'), [TEST_HOME]: home }
  const saved = Object.keys(vars).map((k) => [k, process.env[k]] as const)
  Object.assign(process.env, vars)
  return () => {
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    fs.rmSync(home, { recursive: true, force: true })
  }
}

// ---- scripted messages ----
const base = { uuid: '00000000-0000-0000-0000-000000000000', session_id: 'sdk-1' }
export const init = (sessionId = 'sdk-1', model = 'claude-sonnet-4-5'): SDKMessage => ({ ...base, type: 'system', subtype: 'init', session_id: sessionId, model, cwd: '/', tools: [], mcp_servers: [], apiKeySource: 'none', claude_code_version: '0', permissionMode: 'default', slash_commands: [], output_style: 'default', skills: [], plugins: [] }) as unknown as SDKMessage
export const assistant = (...content: object[]): SDKMessage => ({ ...base, type: 'assistant', parent_tool_use_id: null, message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content, stop_reason: null, usage: {} } }) as unknown as SDKMessage
export const say = (text: string): SDKMessage => assistant({ type: 'text', text })
export const toolUse = (id: string, name: string, input: Record<string, unknown>): SDKMessage => assistant({ type: 'tool_use', id, name, input })
export const toolResult = (id: string, content: string, o: { isError?: boolean; structured?: unknown } = {}): SDKMessage =>
  ({ ...base, type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: !!o.isError }] }, ...(o.structured ? { tool_use_result: o.structured } : {}) }) as unknown as SDKMessage
export const progress = (id: string, name: string, secs: number): SDKMessage => ({ ...base, type: 'tool_progress', tool_use_id: id, tool_name: name, parent_tool_use_id: null, elapsed_time_seconds: secs }) as unknown as SDKMessage
export const usage = (inputTokens: number, outputTokens: number, cacheRead = 0, cacheWrite = 0) => ({ inputTokens, outputTokens, cacheReadInputTokens: cacheRead, cacheCreationInputTokens: cacheWrite, webSearchRequests: 0, costUSD: 0, contextWindow: 0, maxOutputTokens: 0 })
export const done = (o: { cost?: number; turns?: number; models?: Record<string, ReturnType<typeof usage>>; subtype?: string; errors?: string[] } = {}): SDKMessage =>
  ({ ...base, type: 'result', subtype: o.subtype ?? 'success', is_error: false, duration_ms: 1200, duration_api_ms: 1000, num_turns: o.turns ?? 1, result: 'ok', stop_reason: null, total_cost_usd: o.cost ?? 0.5, usage: {}, modelUsage: o.models ?? { 'claude-sonnet-4-5': usage(1000, 200) }, permission_denials: [], errors: o.errors ?? [] }) as unknown as SDKMessage

/** Background-task messages as the CLI sends them (2.1.334): a start with its list, a notification with the list after it (REPLACE semantics). */
const sysMsg = (subtype: string, o: Record<string, unknown>): SDKMessage => ({ ...base, type: 'system', subtype, ...o }) as unknown as SDKMessage
export const taskStarted = (taskId: string, toolUseId: string, description = 'helper agent'): Step[] => [sysMsg('task_started', { task_id: taskId, tool_use_id: toolUseId, description, task_type: 'local_agent' }), sysMsg('background_tasks_changed', { tasks: [{ task_id: taskId, description, task_type: 'local_agent', status: 'running' }] })]
export const taskDone = (taskId: string, toolUseId: string, left: string[] = []): Step[] => [sysMsg('task_notification', { task_id: taskId, tool_use_id: toolUseId, status: 'completed', summary: 'helper agent done' }), sysMsg('background_tasks_changed', { tasks: left.map((id) => ({ task_id: id, description: 'helper agent', task_type: 'local_agent', status: 'running' })) })]

/** The CLI's list of what it holds in the background (a foreground subagent's task_started is never in it). */
export const bgLevel = (ids: string[]): Step => sysMsg('background_tasks_changed', { tasks: ids.map((id) => ({ task_id: id, description: 'helper agent', task_type: 'local_agent', status: 'running' })) })
export const fgStarted = (taskId: string, toolUseId: string): Step => sysMsg('task_started', { task_id: taskId, tool_use_id: toolUseId, description: 'foreground agent', task_type: 'local_agent' })

/** A repo-less setup: config with one repo (cwd must exist, so tests pass a temp dir) and an Anthropic key. */
export function setup(ctx: Ctx, cwd: string, over: Partial<typeof DEFAULT_CONFIG> = {}, key = true): void {
  timing.sealMs = -1 // every folder can be checkpointed now (P09), which makes idle wait on git: tests that are not about checkpoints skip the seal; sealidle.test turns it back on
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: cwd, base: 'origin/main', forge: 'github' }], ...over })
}
let n = 0
export const newRec = (agentId: string, cwd: string, over: Partial<Rec> = {}): Rec => ({
  id: `s-${Math.random().toString(36).slice(2, 8)}`, agentId, repoId: 'r1', cwd, title: 'Add route', prompt: 'do it', source: 'user', state: 'queued', live: false,
  files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: ++n, ...over,
})
