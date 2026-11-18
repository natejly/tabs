import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ConfigError } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { childEnv } from '../claude-code/term.js'
import type { Rec } from '../claude-code/store.js'
import { Chan } from '../opencode/query.js'
import { gateCalls, pickOption, resultText, toolUse, type AcpTool, type GateCall } from './perm.js'
import { Rpc, RpcError, startAgent, type Agent, type AgentRequest, type Notification } from './rpc.js'

/** One ACP agent as configuration: the command to spawn and, for agents that have approval modes, the one to pin. */
export interface AcpAgentConfig {
  command: string
  args: string[]
  /** Extra env for the agent (never read from model output). */
  env?: Record<string, string>
  /** A `session/set_mode` id to pin (e.g. the agent's "ask for everything" mode). The session fails if the agent does not offer it: no pinned mode, no approval guarantee. */
  mode?: string
  /** The agent's own sign-in may be a subscription, which ACP never reveals: attended chats only unless the owner says this agent is metered. */
  unattendedOk?: boolean
}

export const ATTENDED_ONLY = 'ACP agents sign in on their own and may bill a subscription, so they only run attended chats. Use an API-key setup for the agent, or pick another coding engine for background work.'
export const TEST_HOME = 'BOATHOUSE_ACP_HOME'
export const CANCEL_GRACE_MS = 5000

/** Test seam: how the agent is found and started. Production reads BOATHOUSE_ACP_COMMAND (a JSON array: command then args) until a settings page exists. */
export const deps = {
  resolve: (): AcpAgentConfig | undefined => {
    try {
      const a = JSON.parse(process.env.BOATHOUSE_ACP_COMMAND ?? 'null')
      return Array.isArray(a) && a.length && a.every((x) => typeof x === 'string') ? { command: a[0], args: a.slice(1), mode: process.env.BOATHOUSE_ACP_MODE || undefined } : undefined
    } catch { return undefined }
  },
  start: startAgent,
  cancelGraceMs: CANCEL_GRACE_MS,
}

/** The agent's environment: the session's scrubbed env (no API keys, tokens or Boathouse vars), plus the config's own. A test home gives it a throwaway HOME and XDG dirs so it never reads the owner's config or login. */
export function agentEnv(base: Record<string, string | undefined>, extra: Record<string, string> = {}): Record<string, string> {
  const e: Record<string, string | undefined> = { ...childEnv(base), ...extra }
  const h = process.env[TEST_HOME]
  if (h) {
    const d = (n: string): string => (fs.mkdirSync(path.join(h, n), { recursive: true }), path.join(h, n))
    Object.assign(e, { HOME: d('home'), XDG_CONFIG_HOME: d('config'), XDG_DATA_HOME: d('data'), XDG_STATE_HOME: d('state'), XDG_CACHE_HOME: d('cache'), CODEX_HOME: d('codex') })
  }
  return Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
}

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : '')
const CANCELLED = { outcome: { outcome: 'cancelled' } }
const sleep = (ms: number): Promise<'timeout'> => new Promise((r) => { const t = setTimeout(() => r('timeout'), ms); t.unref() })

/**
 * Any ACP agent as an SDK-shaped query: one agent process per session, `session/update` turned into the messages the runner reads, every `session/request_permission` sent to
 * `options.canUseTool` (the gate) and answered with the agent's own allow_once / reject_once option, never an "always" one.
 * Client capabilities are declared empty: no fs, no terminal, so the agent uses its own and the only thing it can ask us for is permission.
 */
export function acpQuery(ctx: Ctx, rec: Rec, { prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query {
  const out = new Chan<SDKMessage>()
  const cwd = options.cwd ?? rec.cwd
  const asks = new Set<AbortController>()
  const tools = new Map<string, AcpTool>() // merged tool_call + tool_call_update by id
  const approved = new Map<string, string>()
  let agent: Agent | undefined
  let rpc: Rpc | undefined
  let sid = ''
  let closed = false
  let prompting: Promise<unknown> | undefined
  let interrupting = false
  let replaying = false
  let pinned: string | undefined
  let turnAt = Date.now()
  let buf = ''
  let lastText = ''

  const msg = (m: Record<string, unknown>): void => out.push({ uuid: randomUUID(), session_id: sid, ...m } as unknown as SDKMessage)
  const assistant = (block: Record<string, unknown>): void => msg({ type: 'assistant', parent_tool_use_id: null, message: { id: randomUUID(), type: 'message', role: 'assistant', model: rec.model ?? 'acp', content: [block], stop_reason: null, usage: {} } })
  const toolResult = (id: string, content: string, isError: boolean): void => msg({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  const flush = (): void => { if (buf.trim()) { lastText = buf; assistant({ type: 'text', text: buf }) } buf = '' }
  const result = (o: { subtype: string; error?: string; empty?: boolean }): void => {
    flush()
    msg({ type: 'result', subtype: o.subtype, is_error: false, ...(o.error ? { errors: [o.error] } : {}), result: lastText, num_turns: o.empty ? 0 : 1, total_cost_usd: 0, duration_ms: Date.now() - turnAt, modelUsage: {}, usage: {} }) // cost is the agent's own business: ACP reports none in v1
    lastText = ''
  }
  const teardown = (): void => { for (const c of asks) c.abort(); agent?.kill() }
  const fail = (e: unknown): void => { if (closed) return; closed = true; rpc?.failAll(new Error('closed')); out.fail(e instanceof Error ? e : new Error(errMsg(e))); teardown() }

  async function gate(g: GateCall, id: string): Promise<boolean> {
    const ctl = new AbortController()
    asks.add(ctl)
    try { return ((await options.canUseTool!(g.toolName, g.input, { signal: ctl.signal, toolUseID: id, suggestions: [] } as never)) as { behavior: string }).behavior === 'allow' } catch { return false } finally { asks.delete(ctl) }
  }
  async function allowAll(calls: GateCall[], id: string): Promise<boolean> {
    const key = JSON.stringify(calls)
    if (approved.get(id) === key) return true
    for (const g of calls) if (!(await gate(g, id))) return false
    if (closed || interrupting) return false
    approved.set(id, key)
    return true
  }

  async function onRequest(r: AgentRequest): Promise<unknown> {
    // Only permission is ours to answer. fs/* and terminal/* were not offered; elicitation and everything else is refused (method not found), never guessed.
    if (r.method !== 'session/request_permission') throw new RpcError(-32601, `Boathouse does not handle ${r.method}`)
    const p = r.params
    if (p.sessionId !== sid || !p.toolCall?.toolCallId) return CANCELLED
    const tc: AcpTool = { ...tools.get(p.toolCall.toolCallId), ...p.toolCall }
    tools.set(tc.toolCallId, tc)
    if (closed || interrupting) return CANCELLED // ACP: every pending request is answered `cancelled` once the turn is cancelled
    const ok = await allowAll(gateCalls(cwd, tc), tc.toolCallId)
    if (closed || interrupting) return CANCELLED
    const opt = pickOption(p.options, ok)
    if (!opt) { if (ok) options.stderr?.('The agent offered no allow-once option; answered cancelled (Boathouse never picks "always")\n'); return CANCELLED }
    return { outcome: { outcome: 'selected', optionId: opt.optionId } }
  }

  /** Kinds that change something or reach out. A call of one of these that starts running with no approval from us means the agent skipped `session/request_permission`: its own rules allowed it. */
  const MUTATING = new Set(['execute', 'edit', 'delete', 'move', 'fetch'])
  /** Too late to stop that call, but not too late to stop the next: end the session and say which agent behaviour broke the guarantee. */
  function unapproved(t: AcpTool): void {
    if (closed || !MUTATING.has(t.kind ?? '') || (t.status !== 'in_progress' && t.status !== 'completed') || approved.has(t.toolCallId)) return
    fail(new Error(`The agent ran a ${t.kind} call ("${(t.title ?? t.toolCallId).slice(0, 80)}") without asking Boathouse first (its own settings allowed it), so the session was stopped. Clear the agent's saved approvals or use another coding engine.`))
  }

  function onNote({ method, params: d }: Notification): void {
    if (method !== 'session/update' || d.sessionId !== sid || replaying) return
    const u = d.update ?? {}
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': if (u.content?.type === 'text') buf += String(u.content.text ?? ''); break
      case 'tool_call': {
        flush()
        const t: AcpTool = { ...tools.get(u.toolCallId), ...u }
        tools.set(u.toolCallId, t)
        for (const x of toolUse(cwd, t)) assistant({ type: 'tool_use', ...x })
        unapproved(t)
        break
      }
      case 'tool_call_update': {
        const t: AcpTool = { ...tools.get(u.toolCallId), ...u }
        tools.set(u.toolCallId, t)
        unapproved(t)
        if (t.status === 'completed' || t.status === 'failed') for (const x of toolUse(cwd, t)) toolResult(x.id, resultText(t) || (t.status === 'failed' ? 'Failed' : 'Done'), t.status === 'failed')
        break
      }
      case 'plan': {
        flush()
        const id = randomUUID()
        const todos = (Array.isArray(u.entries) ? u.entries : []).map((e: { content?: string; status?: string }) => ({ content: String(e.content ?? ''), activeForm: String(e.content ?? ''), status: e.status === 'in_progress' || e.status === 'completed' ? e.status : 'pending' }))
        assistant({ type: 'tool_use', id, name: 'TodoWrite', input: { todos } })
        toolResult(id, 'Plan updated', false)
        break
      }
      case 'current_mode_update': // the agent moved itself to another mode: put it back, an agent that loosens its own approvals is a leak
        if (pinned && u.currentModeId !== pinned) { options.stderr?.(`The agent switched to mode ${String(u.currentModeId)}; restoring ${pinned}\n`); void rpc!.request('session/set_mode', { sessionId: sid, modeId: pinned }).catch(() => undefined) }
        break
    }
  }

  async function runTurn(body: string): Promise<void> {
    turnAt = Date.now()
    interrupting = false
    try {
      const r = await rpc!.request<{ stopReason?: string; usage?: Record<string, number> }>('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: body }] }, 0)
      const u = r.usage
      if (u) rec.tokens = { input: u.inputTokens ?? 0, output: u.outputTokens ?? 0, cacheRead: u.cachedReadTokens ?? 0, cacheWrite: u.cachedWriteTokens ?? 0 }
      switch (r.stopReason) {
        case 'end_turn': result({ subtype: 'success' }); break
        case 'cancelled': result({ subtype: 'error_during_execution', empty: true }); break // the owner's own interrupt: the runner reads it as one
        case 'refusal': result({ subtype: 'error_during_execution', error: 'The agent declined to continue.' }); break
        default: result({ subtype: 'error_during_execution', error: `The agent stopped early (${r.stopReason ?? 'unknown'}).` })
      }
    } catch (e) {
      if (closed) return
      throw e
    }
  }

  async function boot(): Promise<void> {
    const cfg = deps.resolve()
    if (!cfg) throw new Error('No ACP agent is configured.')
    if (rec.source !== 'user' && !cfg.unattendedOk) throw new ConfigError(ATTENDED_ONLY)
    agent = deps.start(cfg.command, cfg.args, cwd, agentEnv(options.env ?? process.env, cfg.env), { onStderr: options.stderr })
    rec.pid = agent.pid
    if (closed) return void agent.kill()
    void agent.exited.then((code) => { rpc?.failAll(new Error('agent exited')); fail(new Error(code === null && !rec.pid ? `Could not start ${cfg.command}` : `The ACP agent exited unexpectedly (status ${code})`)) })
    rpc = new Rpc(agent)
    rpc.onNotification = onNote
    rpc.onRequest = onRequest
    const init = await rpc.request<{ protocolVersion?: number; agentCapabilities?: Record<string, any>; authMethods?: { name?: string; description?: string }[] }>('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'boathouse', title: 'Boathouse', version: '1' } }, 20_000)
    if (init.protocolVersion !== 1) throw new Error(`The agent speaks ACP v${String(init.protocolVersion)}; Boathouse speaks v1.`)
    const caps = init.agentCapabilities ?? {}
    const base = { cwd, mcpServers: [] as unknown[] } // the owner's MCP servers are not passed: tool calls must reach our own gate, not a second path
    const authHint = (init.authMethods ?? []).map((m) => m.description || m.name).filter(Boolean).join('; ')
    const wrap = (e: unknown): never => { throw e instanceof RpcError && e.code === -32000 ? new Error(`The agent isn't signed in.${authHint ? ` ${authHint}.` : ''}`) : e }
    let created: { sessionId: string; modes?: { availableModes?: { id: string }[] } }
    if (options.resume) {
      const gone = (e: unknown): never => { throw e instanceof RpcError && e.code !== -32000 ? new Error('That agent session no longer exists. Start a new session.') : e }
      if (caps.sessionCapabilities?.resume) created = { sessionId: options.resume, ...(await rpc.request<object>('session/resume', { sessionId: options.resume, ...base }).catch(gone)) }
      else if (caps.loadSession) { replaying = true; created = { sessionId: options.resume, ...(await rpc.request<object>('session/load', { sessionId: options.resume, ...base }).catch(gone)) }; replaying = false }
      else throw new Error('This agent cannot resume a session. Start a new session.')
    } else created = await rpc.request('session/new', base).catch(wrap)
    sid = created.sessionId
    if (cfg.mode) {
      if (!created.modes?.availableModes?.some((m) => m.id === cfg.mode)) throw new Error(`The agent does not offer the "${cfg.mode}" mode, so Boathouse cannot pin its approvals. Refusing to run.`)
      await rpc.request('session/set_mode', { sessionId: sid, modeId: cfg.mode })
      pinned = cfg.mode
    }
    msg({ type: 'system', subtype: 'init', model: rec.model ?? 'acp', cwd, tools: [], mcp_servers: [], apiKeySource: 'none', permissionMode: 'default' })
    for await (const m of prompt) {
      if (closed) return
      prompting = runTurn(text(m.message.content)) // one prompt at a time (ACP agents refuse a second): the iterator queues the rest
      await prompting
      prompting = undefined
    }
  }

  async function interrupt(): Promise<void> {
    if (!rpc || !sid || !prompting || interrupting) return
    interrupting = true
    for (const c of asks) c.abort() // pending permission asks answer `cancelled`, as ACP requires
    rpc.notify('session/cancel', { sessionId: sid })
    const done = prompting.then(() => 'done', () => 'done')
    if ((await Promise.race([done, sleep(deps.cancelGraceMs)])) === 'timeout') fail(new Error('The agent ignored the cancel and was stopped.')) // cooperative first, then the process group
  }
  function close(): void {
    if (closed) return
    closed = true
    if (rpc && sid) rpc.notify('session/cancel', { sessionId: sid }) // courtesy: the kill below does not wait for it
    teardown()
    out.close()
  }

  options.abortController?.signal.addEventListener('abort', close)
  void boot().catch((e) => fail(e))
  return { next: () => out.next(), return: async () => (close(), { value: undefined, done: true as const }), throw: async (e: unknown) => (close(), Promise.reject(e)), [Symbol.asyncIterator]() { return this }, interrupt, close } as unknown as Query
}
