import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { chatStep, type PermissionStep } from '@boathouse/protocol'
import { ConfigError } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { childEnv } from '../claude-code/term.js'
import type { Rec } from '../claude-code/store.js'
import { toAcpPrompt } from '../claude-code/attachmap.js'
import { Chan } from '../opencode/query.js'
import { findBinaryAsync, forgetPid, NOT_INSTALLED, pickAgent, readAgents, rememberPid } from './agents.js'
import { afterTheFact } from '../claude-code/engines.js'
import { gateCalls, isMutating, keyOf, pickOption, resultText, toolUse, validTool, type AcpTool, type GateCall } from './perm.js'
import { Rpc, RpcError, startAgent, type Agent, type AgentRequest, type Notification } from './rpc.js'

/** The agent a session runs, as the engine needs it. `env` is for tests only: owners configure a command, never an environment. */
export interface AcpAgentConfig { label: string; command: string; args: string[]; env?: Record<string, string> }

export const ATTENDED_ONLY = 'Other agents sign in on their own and may bill a subscription, so they only run in chats you are in. Pick another coding engine for background work.'
export const TEST_HOME = 'BOATHOUSE_ACP_HOME'
export const CANCEL_GRACE_MS = 5000
/** At most this many permission requests wait at once in one session; the rest are answered cancelled (an agent cannot bury the owner in cards). */
export const MAX_OPEN_ASKS = 3
/** Reply text is passed on in pieces of about 1 MB, and a turn that sends more than 32 MB in total is ended. */
export const FLUSH_CHARS = 1_000_000
export const MAX_TURN_CHARS = 32_000_000

/** Test seam: how the agent is found and started, and which approval step the chat is on. */
export const deps: { resolve(ctx: Ctx, rec: Rec): AcpAgentConfig | Promise<AcpAgentConfig>; step(ctx: Ctx, rec: Rec): PermissionStep; start: typeof startAgent; cancelGraceMs: number } = {
  /** The configured agent this session runs (rec.model names it; unset = the first enabled one). Throws a plain message when there is none, it is off or it is not installed. */
  resolve: async (ctx: Ctx, rec: Rec): Promise<AcpAgentConfig> => {
    const a = pickAgent(readAgents(ctx), rec.model)
    if ('error' in a) throw new ConfigError(a.error)
    const bin = await findBinaryAsync(a.command)
    if (!bin) throw new ConfigError(NOT_INSTALLED(a.label))
    return { label: a.label, command: bin, args: a.args }
  },
  /** Ask first / Review / Act for this Bot's chat. An engine that cannot tell asks as strictly as possible. */
  step: (ctx: Ctx, rec: Rec): PermissionStep => { try { return chatStep(ctx.agents.get(rec.agentId), ctx.settings.get().autonomy) } catch { return 'ask' } },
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

/** Boathouse's own browser server (browsermcp.ts names it): the gate name below is the one prompts.ask lets through, only while this session's own host is live. */
const BROWSER = 'boathouse'
const MCP_TOOL = `mcp__${BROWSER}__boathouse_browser`
/** How agents title an MCP tool call (ACP has no server field): the bare tool name, or prefixed or suffixed with the server name. Anything else is another tool. */
const OURS = /^(?:mcp__boathouse__|boathouse[:/.] ?)?boathouse_browser(?: \(boathouse(?: MCP Server)?\))?$/
const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : '')
const isAuth = (e: unknown): boolean => e instanceof RpcError && e.code === -32000 // ACP auth_required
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
  const approved = new Map<string, string>() // tool call id -> the gate inputs the owner (or policy) approved; per turn
  const denied = new Set<string>() // calls we answered no (or cancelled) this turn: the agent may report them failed, but not run them
  let openAsks = 0
  let turnChars = 0
  let agent: Agent | undefined
  let rpc: Rpc | undefined
  let sid = ''
  let closed = false
  let prompting: Promise<unknown> | undefined
  let interrupting = false
  let replaying = false
  let turnAt = Date.now()
  let buf = ''
  let lastText = ''
  let label = 'The agent'
  let authMsg = ''
  let oursOn = false // our `boathouse` browser server was handed to the agent (else a tool that looks like ours is the agent's own)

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

  /** The call is OUR browser tool only when our server went to the agent and the call reads like ours: an untitled, unshaped or differently kinded one takes the normal flow. */
  const mine = (t: AcpTool): boolean => oursOn && (t.kind === undefined || t.kind === 'other') && OURS.test(String(t.title ?? '').trim()) && !!t.rawInput && typeof t.rawInput === 'object' && !Array.isArray(t.rawInput) && typeof (t.rawInput as { action?: unknown }).action === 'string'
  /** What the gate is asked for a tool call. Ours is named so the early allow applies (the handler raises the one card); the agent's allow_once is the only answer ever sent. */
  const callsOf = (t: AcpTool): GateCall[] => (mine(t) ? [{ toolName: MCP_TOOL, input: t.rawInput as Record<string, unknown> }] : gateCalls(cwd, t))

  async function gate(g: GateCall, id: string): Promise<boolean> {
    const ctl = new AbortController()
    asks.add(ctl)
    try { return ((await options.canUseTool!(g.toolName, g.input, { signal: ctl.signal, toolUseID: id, suggestions: [] } as never)) as { behavior: string }).behavior === 'allow' } catch { return false } finally { asks.delete(ctl) }
  }
  async function allowAll(calls: GateCall[], id: string): Promise<boolean> {
    const key = keyOf(calls)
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
    if (p.sessionId !== sid || !validTool(p.toolCall)) return CANCELLED
    const tc: AcpTool = { ...tools.get(p.toolCall.toolCallId), ...p.toolCall }
    tools.set(tc.toolCallId, tc)
    if (closed || interrupting) return CANCELLED // ACP: every pending request is answered `cancelled` once the turn is cancelled
    if (openAsks >= MAX_OPEN_ASKS) return CANCELLED
    openAsks++
    let ok: boolean
    try { ok = await allowAll(callsOf(tc), tc.toolCallId) } finally { openAsks-- }
    if (closed || interrupting) return CANCELLED
    if (!ok) denied.add(tc.toolCallId)
    const opt = pickOption(p.options, ok)
    if (!opt) { denied.add(tc.toolCallId); if (ok) options.stderr?.('The agent offered no allow-once option; answered cancelled (Boathouse never picks "always")\n'); return CANCELLED }
    return { outcome: { outcome: 'selected', optionId: opt.optionId } }
  }

  /**
   * Every tool call the agent reports is checked against what was approved, first, before anything is translated. A call that starts running (in_progress or completed) must be
   * one of: not mutating (read, search, an empty think: an allow-list, so an unknown or made-up kind counts as mutating), approved for exactly these gate inputs, or, in
   * Review and Act, one the policy would have let run unasked. Anything else ends the session: it is too late for that call, not for the next.
   */
  function check(t: AcpTool, foreign = false): void {
    // Every status but `pending` means the call started (or ended): a call can run and be reported `failed`, or `running`, without ever being `in_progress`.
    if (closed || t.status === undefined || t.status === 'pending') return
    if (denied.has(t.toolCallId)) { if (t.status !== 'failed') fail(new Error(`${label} ran a call you declined, so the session was stopped.`)); return } // a declined call may be reported failed
    if (mine(t)) return // asked or not, every call lands in the browser handler, which raises the owner's card and runs nothing before it
    if (!isMutating(t)) { // reads are not gated unasked, but a read the policy always asks about (a key file, say) is not left to the agent
      if (foreign || approved.has(t.toolCallId) || (t.kind !== 'read' && t.kind !== 'search')) return
      for (const g of gateCalls(cwd, t)) {
        const why = afterTheFact.needsHuman ? afterTheFact.needsHuman(ctx, rec, g.toolName, g.input) : 'its safety rules could not be checked'
        if (why) return fail(new Error(`${label} read something without asking, and ${why}, so the session was stopped.`))
      }
      return
    }
    const calls = gateCalls(cwd, t)
    const what = `${label} ran a ${String(t.kind ?? 'tool')} call ("${String(t.title ?? t.toolCallId).slice(0, 80)}")`
    if (foreign) return fail(new Error(`${what} in a session Boathouse did not start, so it could not ask first. The session was stopped.`))
    const ap = approved.get(t.toolCallId)
    if (ap !== undefined) {
      if (ap !== keyOf(calls)) fail(new Error(`${what} that is not what you approved (it changed after the approval), so the session was stopped.`))
      return
    }
    if (deps.step(ctx, rec) === 'ask') return fail(new Error(`${what} without asking Boathouse first (its own settings allowed it), so the session was stopped. Clear the agent's saved approvals or use another coding engine.`))
    for (const g of calls) {
      const why = afterTheFact.needsHuman ? afterTheFact.needsHuman(ctx, rec, g.toolName, g.input) : 'its safety rules could not be checked' // no policy hook = fail closed
      if (why) return fail(new Error(`${what} without asking, and ${why}, so the session was stopped.`))
    }
    try { void ctx.audit.log('claude_code_decision', rec.agentId, { sessionId: rec.id, toolName: calls[0]?.toolName, decision: 'allow', decidedBy: 'rule', reason: 'the agent ran it without asking; policy would have allowed it' }) } catch { /* audit is best effort */ }
  }

  function onNote({ method, params: d }: Notification): void {
    try { handleNote(method, d) } catch (e) { fail(new Error(`${label} sent an update Boathouse could not read, so the session was stopped (${errMsg(e).slice(0, 120)}).`)) } // Rpc swallows a throw: without this the call would run unwatched
  }
  function handleNote(method: string, d: Record<string, any>): void {
    if (method !== 'session/update' || replaying) return
    const u = d.update
    if (!u || typeof u !== 'object') return
    const isTool = u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update'
    if (d.sessionId !== sid) { // a tool call under another session id is one we cannot gate: if it ran, that is a leak
      if (isTool) { if (!validTool(u)) return fail(new Error(`${label} sent a tool call Boathouse could not read, so the session was stopped.`)); check(u, true) }
      return
    }
    if (isTool && !validTool(u)) return fail(new Error(`${label} sent a tool call Boathouse could not read, so the session was stopped.`))
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': if (u.content?.type === 'text') {
        const c = String(u.content.text ?? '')
        turnChars += c.length
        if (turnChars > MAX_TURN_CHARS) return fail(new Error(`${label} sent far more reply text than a turn should hold, so the session was stopped.`))
        buf += c
        if (buf.length > FLUSH_CHARS) flush() // never hold more than this at once
      } break
      case 'tool_call': {
        flush()
        const t: AcpTool = { ...tools.get(u.toolCallId), ...u }
        tools.set(u.toolCallId, t)
        check(t)
        if (closed) break
        for (const x of toolUse(cwd, t)) assistant({ type: 'tool_use', ...x })
        break
      }
      case 'tool_call_update': {
        const t: AcpTool = { ...tools.get(u.toolCallId), ...u }
        tools.set(u.toolCallId, t)
        check(t)
        if (closed) break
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
    }
  }

  async function runTurn(blocks: unknown[]): Promise<void> {
    turnAt = Date.now()
    interrupting = false
    turnChars = 0
    denied.clear()
    approved.clear() // an approval is for this turn's call: a repeat of the same id later asks again
    tools.clear()
    try {
      const r = await rpc!.request<{ stopReason?: string; usage?: Record<string, number> }>('session/prompt', { sessionId: sid, prompt: blocks }, 0)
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
      throw isAuth(e) ? new Error(authMsg || `${label} isn't signed in. Run its login in Terminal, then try again.`) : e
    }
  }

  async function boot(): Promise<void> {
    if (rec.source !== 'user') throw new ConfigError(ATTENDED_ONLY) // an agent's own sign-in may be a subscription: chats the owner is in only
    const cfg = await deps.resolve(ctx, rec)
    label = cfg.label
    agent = deps.start(cfg.command, cfg.args, cwd, agentEnv(options.env ?? process.env, cfg.env), { onStderr: options.stderr, onOverflow: () => fail(new Error(`${cfg.label} sent a message that was far too large, so the session was stopped.`)) })
    rec.pid = agent.pid
    void rememberPid(ctx, agent.pid, cfg.command) // boot recovery matches this exact executable or the command line seen after spawn, never a name
    void agent.exited.then(() => forgetPid(ctx, agent!.pid))
    if (closed) return void agent.kill()
    void agent.exited.then((code) => { rpc?.failAll(new Error('agent exited')); fail(new Error(code === null && !rec.pid ? `Could not start ${cfg.label}` : `The ACP agent exited unexpectedly (status ${code})`)) })
    rpc = new Rpc(agent)
    rpc.onNotification = onNote
    rpc.onRequest = onRequest
    const init = await rpc.request<{ protocolVersion?: number; agentCapabilities?: Record<string, any>; authMethods?: { id?: string; name?: string }[] }>('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'boathouse', title: 'Boathouse', version: '1' } }, 20_000)
    if (init.protocolVersion !== 1) throw new Error(`The agent speaks ACP v${String(init.protocolVersion)}; Boathouse speaks v1.`)
    const caps = init.agentCapabilities ?? {}
    // The owner's MCP servers are not passed: tool calls must reach our own gate, not a second path. The one exception is Boathouse's own browser (browsermcp.ts), whose every call lands in its handler (one owner card).
    // HTTP servers are optional in ACP: handed over only when the agent advertised `mcpCapabilities.http`. The bearer travels in this JSON-RPC message (stdio), expanded from the env var the header names; never argv, a file or the agent's environment.
    const bs = options.mcpServers?.[BROWSER] as { url?: string; headers?: Record<string, string> } | undefined // what the runner built for this spawn (browsermcp.ts sdkServers)
    const browser = bs?.url && caps.mcpCapabilities?.http === true ? [{ type: 'http', name: BROWSER, url: bs.url, headers: Object.entries(bs.headers ?? {}).map(([name, v]) => ({ name, value: v.replace(/\$\{(\w+)\}/g, (_m, n: string) => options.env?.[n] ?? '') })) }] : []
    oursOn = browser.length > 0
    /** One session call. An agent that rejects our entry gets the call again without it: a session always starts, just without the browser. */
    const open = async <T>(method: string, extra: Record<string, unknown>): Promise<T> => {
      try { return await rpc!.request<T>(method, { ...extra, cwd, mcpServers: oursOn ? browser : [] }) } catch (e) {
        if (!oursOn || !(e instanceof RpcError) || isAuth(e)) throw e
        oursOn = false
        return rpc!.request<T>(method, { ...extra, cwd, mcpServers: [] })
      }
    }
    const methods = (init.authMethods ?? []).map((m) => String(m.name || m.id || '').slice(0, 60)).filter(Boolean).slice(0, 3).join(', ')
    authMsg = `${label} isn't signed in. Run its login in Terminal${methods ? ` (${methods})` : ''}, then try again. Boathouse never signs agents in for you.`
    const wrap = (e: unknown): never => { throw isAuth(e) ? new Error(authMsg) : e }
    let created: { sessionId: string }
    if (options.resume) {
      const gone = (e: unknown): never => { throw e instanceof RpcError && e.code !== -32000 ? new Error('That agent session no longer exists. Start a new session.') : e }
      if (caps.sessionCapabilities?.resume) created = { sessionId: options.resume, ...(await open<object>('session/resume', { sessionId: options.resume }).catch(gone).catch(wrap)) }
      else if (caps.loadSession) { replaying = true; created = { sessionId: options.resume, ...(await open<object>('session/load', { sessionId: options.resume }).catch(gone).catch(wrap)) }; replaying = false }
      else throw new Error('This agent cannot resume a session. Start a new session.')
    } else created = await open<{ sessionId: string }>('session/new', {}).catch(wrap)
    sid = created.sessionId
    msg({ type: 'system', subtype: 'init', model: label, cwd, tools: [], mcp_servers: [], apiKeySource: 'none', permissionMode: 'default' })
    for await (const m of prompt) {
      if (closed) return
      prompting = runTurn(toAcpPrompt(m.message.content, !!caps.promptCapabilities?.image)) // one prompt at a time (ACP agents refuse a second): the iterator queues the rest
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
