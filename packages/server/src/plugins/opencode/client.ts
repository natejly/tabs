import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ConfigError, safeProviderText, stallMs, type BetaMessage, type ClaudeClient, type Msg, type ReviewRequest, type StreamHandlers, type ToolParam, type TurnRequest } from '../../claude.js'
import { log } from '../../log.js'
import { ProviderError, StreamStall } from '../../providers/wire.js'
import type { Tokens } from '../../usage.js'
import { blocksOf, canon, defang, fp, flatten, isMark, sha, splitSystem } from '../claude-plan/client.js'
import { errResult, park, startMcpHost, toMcp, type CallExtra, type CallParams, type McpHost, type McpResult } from '../claude-plan/mcphost.js'
import { connectedProviders, ocApi, type OcApi, type OcEvent } from './api.js'
import { NOT_INSTALLED, resolveOpenCode, SIGN_IN_HINT, SIGNED_OUT, startServer, type Server } from './cli.js'
import { botRules, type Rule } from './perm.js'

// This file drives the owner's own `opencode serve` as a model. Like the Claude plan backend it must never run a Boathouse tool: a tool call from OpenCode
// is only parked until the agent loop (which owns the gate, taint, budget and audit) hands back a result for that exact tool_use id. OpenCode's own tools are
// all denied (perm.ts `botRules`), so the model can only see and call Boathouse's tools, exposed through the local MCP server (../claude-plan/mcphost.ts).

export interface OpenCodeDeps {
  enabled(): boolean
  /** Test seam: where the CLI is looked up. */
  bin?(): string | undefined
}

const SERVER = 'boathouse'
const PREFIX = `${SERVER}_` // OpenCode names an MCP tool `<server>_<tool>`
const AGENT = 'boathouse-bot'
const OFF = 'Turn on OpenCode models in Settings → Models first.'
/** Only chats the owner is sitting at (same set as the Claude plan backend). Everything else is refused. */
const ATTENDED = new Set<string>(['user', 'task', 'triage'])
const MAX_LIVE = 4
const IDLE_MS = 10 * 60_000
const OUTSTANDING_MS = 6 * 3_600_000
const REVIEW_MS = 120_000
const REVIEW_IDLE_MS = 5 * 60_000
/** A parked MCP call may wait through an approval card: the longest we hold one (OpenCode's own MCP execution timeout is set to this). */
const EXEC_TIMEOUT_MS = OUTSTANDING_MS
/** OpenCode reports an MCP server `connected` a moment before its tools reach the model (measured on 2.0.20: a turn that starts at once runs without them, 100 ms is enough). No API says when they are in. */
const MCP_SETTLE_MS = 300

export const ocRef = (model: string): { providerID: string; id: string } | undefined => {
  const m = model.replace(/^opencode:/, '')
  const i = m.indexOf('/')
  return i > 0 && i < m.length - 1 ? { providerID: m.slice(0, i), id: m.slice(i + 1) } : undefined
}

/** The config file a server is started with (OPENCODE_CONFIG): our agent with the Bot's system prompt, our MCP server, and nothing that spends or touches anything else. */
export function botConfig(o: { system: string }): Record<string, unknown> {
  return { ...base(), default_agent: AGENT, agents: { [AGENT]: { mode: 'primary', system: o.system.trim() || 'You are a helpful assistant.', permissions: botRules(SERVER) } } }
}
/** Our MCP server, added to a running OpenCode once its folder exists (a config entry loads in the background, and a first turn that races it runs without Boathouse's tools). The token is never written to disk. */
const mcpConfig = (url: string, token: string): Record<string, unknown> => ({ type: 'remote', url, headers: { Authorization: `Bearer ${token}` }, codemode: false, timeout: { execution: EXEC_TIMEOUT_MS } })
/** Settings that apply to every server we start: no background model calls, no file edits tracked, nothing shared or updated. */
const base = (): Record<string, unknown> => ({ permissions: botRules(SERVER), warming: false, snapshots: false, lsp: false, formatter: false, websearch: false, share: 'disabled', update: 'disable' })

// ---------------------------------------------------------------- sessions

interface Emitted { name: string; input: string; returned: boolean; consumed: boolean; delivered: boolean }
type Outcome = { message: BetaMessage } | { error: Error }
interface Step { blocks: ({ type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> })[]; names: Map<string, string>; returned: boolean }

interface Session {
  key: string
  rkey: string
  dir: string
  server: Server
  api: OcApi
  sid: string
  sse: AbortController
  mcp?: McpHost
  /** Latest request's client tools (input_schema only); the MCP list reads this. */
  tools: ToolParam[]
  toolSig?: string
  emitted: Map<string, Emitted>
  results: Map<string, McpResult>
  parked: Map<string, (r: McpResult) => void>
  fp?: string
  idle: boolean
  busy: boolean
  owned?: boolean
  dead: boolean
  failed: boolean
  /** A model message is owed to the caller; cleared when one is returned. */
  owing: boolean
  outcome?: Outcome
  waiter?: (o: Outcome) => void
  h?: StreamHandlers
  streamTools?: string[]
  reqModel: string
  step?: Step
  /** Tokens of steps that finished after their message was returned (a tool step ends once its results are in); added to the next message. */
  carry: Tokens
  err: string
  watch: boolean
  stallT?: ReturnType<typeof setTimeout>
  ttl?: ReturnType<typeof setTimeout>
  usedAt: number
}

const abortError = (): Error => Object.assign(new Error('The OpenCode call was stopped'), { name: 'AbortError' })
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const outstanding = (s: Session): string[] => [...s.emitted].filter(([, e]) => e.returned && !e.delivered).map(([id]) => id)
const nameOf = (t: ToolParam): string => (t as { name: string }).name
const clientTools = (tools: ToolParam[]): ToolParam[] => tools.filter((t) => (t as { input_schema?: unknown }).input_schema)
const zero = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
const add = (a: Tokens, b: Tokens): Tokens => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, serverTools: 0 })
const tokensOf = (t: any): Tokens => ({ input: t?.input ?? 0, output: (t?.output ?? 0) + (t?.reasoning ?? 0), cacheRead: t?.cache?.read ?? 0, cacheWrite: t?.cache?.write ?? 0, serverTools: 0 })
const text = (bs: any[]): string => bs.filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n\n')

/** A provider failure as the loop's error types: sign-in problems say how to sign in; the rest keep OpenCode's own words, scrubbed. */
export function mapFailure(e: { type?: string; message?: string; status?: number } | undefined): Error {
  const msg = safeProviderText(e?.message) || e?.type || 'OpenCode failed'
  if (/auth/i.test(e?.type ?? '') || e?.status === 401 || e?.status === 403) return new ConfigError(`OpenCode's model provider refused the sign-in (${msg}). ${SIGN_IN_HINT}`)
  return new ProviderError('OpenCode', e?.status, msg)
}

export function createOpenCodeClient(deps: OpenCodeDeps): ClaudeClient & { stopAll(): number } {
  const bin = (): string | undefined => (deps.bin ? deps.bin() : resolveOpenCode())
  const sessions = new Map<string, Session>()
  const locks = new Map<string, Promise<unknown>>()
  const sticky = new Map<string, Error>()
  const reviews = new Set<AbortController>()
  let rev: { server: Server; api: OcApi; dir: string; cwd: string; t?: ReturnType<typeof setTimeout> } | undefined
  let revBoot: Promise<NonNullable<typeof rev>> | undefined

  // ---- process lifecycle

  /** The server dies for certain (a timer, so a slow session delete cannot keep it alive); the session is deleted first when it answers, so a Bot's chat does not linger in the owner's OpenCode history. */
  function stopServer(server: Server, api?: OcApi, sid?: string): void {
    const k = setTimeout(() => server.kill(), 1500)
    k.unref()
    if (!api || !sid) return server.kill()
    void api.del(`/api/session/${sid}`).catch(() => undefined).finally(() => { clearTimeout(k); server.kill() })
  }
  function kill(s: Session): void {
    if (s.dead) return
    s.dead = true
    clearTimeout(s.stallT)
    clearTimeout(s.ttl)
    s.sse.abort()
    for (const done of [...s.parked.values()]) done(errResult('Boathouse stopped this call'))
    s.mcp?.close()
    try { fs.rmSync(s.dir, { recursive: true, force: true }) } catch { /* best effort */ }
    stopServer(s.server, s.api, s.sid)
  }
  function drop(s: Session): void {
    kill(s)
    if (sessions.get(s.key) === s) sessions.delete(s.key)
  }
  function settle(s: Session, o: Outcome): void {
    clearTimeout(s.stallT)
    s.owing = false
    const w = s.waiter
    s.waiter = undefined
    if (w) w(o); else s.outcome = o
  }
  function fail(s: Session, e: Error): void {
    if (s.failed) return
    s.failed = true
    if (!s.waiter && e instanceof ConfigError) sticky.set(s.key, e)
    settle(s, { error: e })
    drop(s)
  }
  function arm(s: Session): void {
    clearTimeout(s.stallT)
    if (s.watch) s.stallT = setTimeout(() => fail(s, new StreamStall(stallMs())), stallMs())
  }
  function touch(s: Session): void {
    s.usedAt = Date.now()
    clearTimeout(s.ttl)
    s.ttl = setTimeout(() => drop(s), outstanding(s).length ? OUTSTANDING_MS : IDLE_MS)
    s.ttl.unref()
  }

  // ---- MCP: lists the turn's tools and parks each call. It has no way to run anything.

  const sigOf = (tools: ToolParam[]): string => sha(JSON.stringify(clientTools(tools).map((t) => [nameOf(t), (t as { description?: string }).description, (t as { input_schema?: unknown }).input_schema])))

  async function call(s: Session, p: CallParams, extra: CallExtra): Promise<McpResult> {
    let e: [string, Emitted] | undefined
    const find = (): [string, Emitted] | undefined => [...s.emitted].find(([, x]) => !x.consumed && x.name === p.name && x.input === canon(p.arguments ?? {}))
    // the call can overtake our reading of the event that announced it by a moment
    for (let n = 0; !(e = find()) && n < 10; n++) await sleep(50)
    if (!e || !s.tools.some((t) => nameOf(t) === p.name)) {
      log.warn('opencode', 'refused an MCP tool call', { tool: p.name })
      return errResult('Not a tool call Boathouse issued.')
    }
    const [id, em] = e
    em.consumed = true
    const have = s.results.get(id)
    if (have) { s.results.delete(id); return have }
    return park(p, extra, (done) => { s.parked.set(id, done) }, () => s.parked.delete(id))
  }

  // ---- OpenCode events

  /** Closes the model message the loop is waiting for. A step with Boathouse tool calls is complete once it is streamed (its results come later); a text step, when it ends. */
  function finish(s: Session, stop: 'tool_use' | 'end_turn' | 'max_tokens', usage: Tokens): void {
    const st = s.step
    if (!st || st.returned || !s.owing) return
    st.returned = true
    const content: any[] = []
    for (const b of st.blocks) {
      if (b.type === 'text') content.push({ type: 'text', text: b.text, citations: null })
      else if (stop === 'tool_use') { content.push(b); s.emitted.get(b.id)!.returned = true }
    }
    const u = add(s.carry, usage)
    s.carry = zero()
    s.h?.usage?.(u)
    settle(s, { message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: s.reqModel, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: u.input, output_tokens: u.output, cache_read_input_tokens: u.cacheRead, cache_creation_input_tokens: u.cacheWrite, server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 } } } as unknown as BetaMessage })
  }

  function onEvent(s: Session, ev: OcEvent): void {
    const d = ev.data ?? {}
    if (d.sessionID !== s.sid) return
    const h = s.h
    arm(s)
    switch (ev.type) {
      case 'permission.asked': void s.api.post(`/api/session/${s.sid}/permission/${d.id}/reply`, { decision: 'reject', message: 'Boathouse tools only.' }).catch(() => undefined); break // never allowed: the rules deny everything else, so this is a bug or a race
      case 'session.step.started': s.step = { blocks: [], names: new Map(), returned: false }; break
      case 'session.text.started': h?.start('text'); break
      case 'session.text.delta': if (typeof d.delta === 'string') h?.delta('text', d.delta); break
      case 'session.text.ended': if (typeof d.text === 'string' && d.text) s.step?.blocks.push({ type: 'text', text: d.text }); break
      case 'session.reasoning.started': h?.start('thinking'); break
      case 'session.reasoning.delta': if (typeof d.delta === 'string') h?.delta('thinking', d.delta); break // shown, never kept
      case 'session.tool.input.started': {
        const n = String(d.name ?? '')
        if (!s.step) break
        if (n.startsWith(PREFIX) && s.tools.some((t) => nameOf(t) === n.slice(PREFIX.length))) { s.step.names.set(d.id, n.slice(PREFIX.length)); h?.tool?.(n.slice(PREFIX.length)) } else log.warn('opencode', 'ignored a tool OpenCode does not have', { name: n.slice(0, 80) }) // it answers "invalid tool" itself and the model carries on
        break
      }
      case 'session.tool.input.delta': { const n = s.step?.names.get(d.id); if (n && s.streamTools?.includes(n) && typeof d.delta === 'string') h?.toolInput?.(d.id, n, d.delta); break }
      case 'session.tool.called': {
        const name = s.step?.names.get(d.id)
        if (!name) break
        const input = (d.input && typeof d.input === 'object' ? d.input : {}) as Record<string, unknown>
        s.emitted.set(d.id, { name, input: canon(input), returned: false, consumed: false, delivered: false })
        s.step!.blocks.push({ type: 'tool_use', id: String(d.id), name, input })
        break
      }
      case 'session.step.streamed': if (s.step?.blocks.some((b) => b.type === 'tool_use')) finish(s, 'tool_use', zero()); break
      case 'session.step.ended': {
        const t = tokensOf(d.tokens)
        if (!s.step || s.step.returned) { s.carry = add(s.carry, t); break } // a tool step: its message went out when it streamed
        if (d.finish === 'tool-calls') { s.carry = add(s.carry, t); break } // only tools OpenCode does not have: it goes on to the next step on its own
        finish(s, d.finish === 'length' ? 'max_tokens' : 'end_turn', t)
        break
      }
      case 'session.retry.scheduled': h?.retrying?.(); break
      case 'session.execution.succeeded': s.idle = true; if (s.owing) { s.step = s.step ?? { blocks: [], names: new Map(), returned: false }; finish(s, 'end_turn', zero()) } break
      case 'session.execution.interrupted': s.idle = true; if (s.owing) fail(s, new ProviderError('OpenCode', undefined, 'the OpenCode session was interrupted')); break
      case 'session.execution.failed': s.idle = true; if (s.owing) fail(s, mapFailure(d.error)); else if (/auth/i.test(d.error?.type ?? '')) sticky.set(s.key, mapFailure(d.error)); break
    }
  }

  async function pump(s: Session, connected: () => void): Promise<void> {
    for (let fails = 0; !s.dead;) {
      try {
        for await (const ev of s.api.events(s.sse.signal)) {
          fails = 0
          if (ev.type === 'server.connected') connected()
          else try { onEvent(s, ev) } catch (e) { log.warn('opencode', 'event failed', { message: String((e as Error)?.message).slice(0, 100) }) }
        }
      } catch (e) { if (s.dead) return; s.err = String((e as Error)?.message ?? e).slice(-300) }
      if (s.dead) return
      if (++fails > 5) return fail(s, new ProviderError('OpenCode', undefined, 'lost the connection to OpenCode'))
      await sleep(300 * fails)
    }
  }

  // ---- spawn

  /** A server that is up, speaks v2 and has a provider signed in; config + working folder live in a 0700 temp dir that dies with it. */
  async function boot(system: string): Promise<{ server: Server; api: OcApi; dir: string; cwd: string; providers: string[] }> {
    const exe = bin()
    if (!exe) throw new ConfigError(NOT_INSTALLED)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boathouse-oc-'))
    fs.chmodSync(dir, 0o700)
    const cwd = path.join(dir, 'cwd')
    fs.mkdirSync(cwd)
    const cfg = path.join(dir, 'opencode.json')
    fs.writeFileSync(cfg, JSON.stringify(botConfig({ system })), { mode: 0o600 })
    let server: Server | undefined
    try {
      server = await startServer(exe, cwd, { ...process.env, OPENCODE_CONFIG: cfg }, { onStderr: () => {} })
      const api = ocApi(server.url, server.password)
      const info = await api.get<{ version?: string }>('/api/info')
      if (!/^2\./.test(info.version ?? '')) throw new ConfigError(`Boathouse needs OpenCode 2.x (this is ${info.version ?? 'unknown'}). Run \`opencode upgrade\`.`)
      const providers = await connectedProviders(api, cwd)
      if (!providers.length) throw new ConfigError(SIGNED_OUT)
      return { server, api, dir, cwd, providers }
    } catch (e) {
      server?.kill()
      fs.rmSync(dir, { recursive: true, force: true })
      throw e instanceof ConfigError || e instanceof ProviderError ? e : e instanceof Error && /ENOENT|EACCES/.test(e.message) ? new ConfigError(NOT_INSTALLED) : new ProviderError('OpenCode', undefined, safeProviderText(e instanceof Error ? e.message : '') || 'could not start OpenCode')
    }
  }

  async function checkModel(api: OcApi, cwd: string, ref: { providerID: string; id: string }, providers: string[]): Promise<void> {
    if (!providers.includes(ref.providerID)) throw new ConfigError(`OpenCode isn't signed in to ${ref.providerID}. ${SIGN_IN_HINT}`)
    const models = (await api.get<{ providerID: string; id: string; enabled?: boolean }[]>('/api/model', cwd)) ?? []
    if (!models.some((m) => m.providerID === ref.providerID && m.id === ref.id && m.enabled !== false)) throw new ConfigError(`OpenCode does not offer ${ref.providerID}/${ref.id}. Pick another model in Settings → Models.`)
  }

  async function create(key: string, rkey: string, model: string, system: string, tools: ToolParam[], title: string): Promise<Session> {
    const ref = ocRef(model)
    if (!ref) throw new ConfigError(`"${model}" is not an OpenCode model. Pick one in Settings → Models.`)
    const s = { key, rkey, tools: [], emitted: new Map(), results: new Map(), parked: new Map(), idle: true, busy: false, dead: false, failed: false, owing: false, reqModel: model, carry: zero(), err: '', watch: false, usedAt: Date.now(), sse: new AbortController(), toolSig: sigOf(tools) } as unknown as Session
    s.tools = clientTools(tools)
    // The MCP server first (OpenCode connects to it when it starts), then OpenCode with its URL and token in a file only we and it read.
    let host: McpHost | undefined
    let booted: Awaited<ReturnType<typeof boot>> | undefined
    try {
      host = await startMcpHost({
        list: () => s.tools.map((t) => ({ name: nameOf(t), description: (t as { description?: string }).description ?? '', inputSchema: (t as { input_schema: any }).input_schema })),
        call: (p, extra) => call(s, p, extra),
      })
      s.mcp = host
      booted = await boot(system)
      Object.assign(s, { server: booted.server, api: booted.api, dir: booted.dir })
      void booted.server.exited.then((code) => { if (!s.dead && !s.failed) fail(s, new ProviderError('OpenCode', undefined, `OpenCode exited unexpectedly (status ${code})${s.err ? `: ${safeProviderText(s.err)}` : ''}`)) })
      let up!: () => void
      const connected = new Promise<void>((r) => (up = r))
      void pump(s, up)
      await Promise.race([connected, sleep(10_000).then(() => { throw new ProviderError('OpenCode', undefined, 'OpenCode did not open its event stream') })])
      await booted.api.put(`/api/experimental/mcp/${SERVER}`, { config: mcpConfig(`http://127.0.0.1:${host.port}/mcp`, host.token) }, booted.cwd)
      for (let n = 0; ; n++) {
        const m = (await booted.api.get<{ name: string; status?: { status?: string } }[]>('/api/mcp', booted.cwd).catch(() => [])) ?? []
        const st = m.find((x) => x.name === SERVER)?.status?.status
        if (st === 'connected') break
        if (st === 'failed' || n > 100) throw new ProviderError('OpenCode', undefined, 'OpenCode could not connect to Boathouse tools')
        await sleep(150)
      }
      await sleep(MCP_SETTLE_MS)
      await checkModel(booted.api, booted.cwd, ref, booted.providers)
      const made = await booted.api.post<{ id: string }>('/api/session', { title, agent: AGENT, location: { directory: booted.cwd }, model: ref, permissions: botRules(SERVER) as Rule[] }) // a title of our own: OpenCode would otherwise spend a model call naming the session
      s.sid = made.id
    } catch (e) {
      s.dead = true
      s.sse.abort()
      host?.close()
      booted?.server.kill()
      if (booted) fs.rmSync(booted.dir, { recursive: true, force: true })
      throw e
    }
    return s
  }

  function room(): void {
    while (sessions.size >= MAX_LIVE) {
      const lru = [...sessions.values()].filter((x) => !x.busy && !outstanding(x).length).sort((a, b) => a.usedAt - b.usedAt)[0]
      if (!lru) throw new ConfigError('Too many OpenCode chats are running at once. Finish or stop one first.')
      drop(lru)
    }
  }

  async function send(s: Session, prompt: string): Promise<void> {
    s.idle = false
    s.owing = true
    s.step = undefined
    try { await s.api.post(`/api/session/${s.sid}/prompt`, { text: prompt }) } catch (e) { fail(s, e instanceof Error ? new ProviderError('OpenCode', undefined, safeProviderText(e.message) || 'OpenCode did not take the message') : e as Error) }
  }

  function wait(s: Session, signal?: AbortSignal): Promise<Outcome> {
    if (s.outcome) { const o = s.outcome; s.outcome = undefined; return Promise.resolve(o) }
    if (s.dead) return Promise.resolve({ error: new ProviderError('OpenCode', undefined, 'OpenCode is not running') })
    return new Promise((resolve, reject) => {
      const onAbort = () => { s.waiter = undefined; drop(s); reject(abortError()) }
      if (signal?.aborted) return onAbort()
      signal?.addEventListener('abort', onAbort, { once: true })
      s.waiter = (o) => { signal?.removeEventListener('abort', onAbort); resolve(o) }
    })
  }

  /** ponytail: polls every 20ms; only used while OpenCode finishes its previous turn. */
  async function untilIdle(s: Session, signal?: AbortSignal): Promise<void> {
    const t0 = Date.now()
    while (!s.idle && !s.dead) {
      if (signal?.aborted) { drop(s); throw abortError() }
      if (Date.now() - t0 > stallMs()) { drop(s); throw new StreamStall(stallMs()) }
      await sleep(20)
    }
  }

  const lock = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(key) ?? Promise.resolve()
    const run = prev.catch(() => {}).then(fn)
    const tail = run.catch(() => {})
    locks.set(key, tail)
    void tail.then(() => { if (locks.get(key) === tail) locks.delete(key) })
    return run
  }

  // ---- stream

  /** The tail's text. Pictures and files cannot go through `opencode serve`'s prompt, so the model is told they were there. */
  const prose = (bs: any[]): string => [text(bs), ...bs.filter((b) => b.type === 'image' || b.type === 'document').map((b) => `[The owner sent ${b.type === 'image' ? 'an image' : 'a file'}; this model backend cannot see it.]`)].filter(Boolean).join('\n\n')

  async function turn(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    const model = req.model
    const { stable, volatile } = splitSystem(req.system)
    const rkey = `${model}\0${sha(stable)}`
    const key = `${req.agentId}\0${req.sessionId}`

    const stop = sticky.get(key)
    if (stop) { sticky.delete(key); throw stop }
    let s = sessions.get(key)
    let why = 'new'
    if (s?.dead) { drop(s); s = undefined; why = 'dead' }
    if (s && s.rkey !== rkey) { drop(s); s = undefined; why = 'model-or-prompt' }

    // The tail: everything after the last assistant message.
    const msgs = req.messages
    let i = msgs.length
    while (i > 0 && msgs[i - 1]!.role === 'user') i--
    const before = msgs.slice(0, i)
    const tail = msgs.slice(i).flatMap(blocksOf)
    const results = tail.filter((b) => b.type === 'tool_result')
    const others = tail.filter((b) => b.type !== 'tool_result')
    const ids = results.map((r) => String(r.tool_use_id))
    const prior = fp(before)

    const toolSig = sigOf(req.tools)
    let mode: 'continue' | 'turn' | 'seed' = 'seed'
    if (s && s.toolSig !== toolSig) why = 'tools' // OpenCode reads the MCP tool list when it connects, so a changed set means a fresh process
    if (s && s.toolSig === toolSig) {
      const out = outstanding(s)
      const same = out.length === ids.length && out.every((x) => ids.includes(x))
      if (out.length) mode = same && s.fp === prior ? 'continue' : 'seed'
      else if (!ids.length && s.fp === prior) mode = 'turn'
      if (mode === 'turn') { await untilIdle(s, req.signal); if (s.dead) { mode = 'seed'; why = 'dead' } }
      if (mode === 'seed' && why === 'new') why = 'history'
    }
    if (mode === 'seed') {
      if (s) drop(s)
      room()
      s = await create(key, rkey, model, stable, req.tools, `Boathouse chat ${req.sessionId ?? ''}`.trim())
      sessions.set(key, s)
    }
    const live = s!
    live.busy = true
    live.owned = !!req.signal
    live.h = h
    live.streamTools = req.streamTools
    live.reqModel = model
    live.watch = true
    touch(live)
    arm(live)
    const vol = volatile ? `<system-context>\n${defang(volatile)}\n</system-context>\n\n` : ''
    try {
      if (req.signal?.aborted) { drop(live); throw abortError() }
      if (mode === 'continue') {
        live.owing = true
        live.step = undefined
        // steers and the final-round note ride on the last result
        results.forEach((r, n) => {
          const id = String(r.tool_use_id)
          const mc = toMcp(r, n === results.length - 1 ? others.filter((b) => !isMark(b)) : [])
          live.emitted.get(id)!.delivered = true
          const parked = live.parked.get(id)
          if (parked) parked(mc); else live.results.set(id, mc)
        })
      } else if (mode === 'turn' || (!before.length && !results.length)) {
        await send(live, `${vol}${prose(others) || '(continue)'}`) // a live session, or the very first message: nothing to replay
      } else {
        const hist = results.length ? [...before, { role: 'user', content: results } as Msg] : before
        const owner = (m: Msg) => m.role === 'user' && blocksOf(m).some((b) => b.type !== 'tool_result' && !isMark(b))
        const cur = results.length ? Math.max(0, before.map(owner).lastIndexOf(true)) : hist.length // the running turn starts at the owner message its results answer
        const flat = flatten(hist, cur)
        log.info('opencode', 'respawn', { reason: why, messages: hist.length, chars: flat.length }) // counts only, to server.log
        await send(live, `${flat}\n\n${vol}${prose(others) || 'Continue the conversation from the latest turn above.'}`)
      }
      const o = await wait(live, req.signal)
      if ('error' in o) throw o.error
      live.fp = fp([...msgs, { role: 'assistant', content: o.message.content } as Msg])
      return o.message
    } finally {
      live.busy = false
      live.watch = false
      live.h = undefined
      clearTimeout(live.stallT)
      if (!live.dead) touch(live)
    }
  }

  const gate = (source: string | undefined): void => {
    if (!deps.enabled()) throw new ConfigError(OFF)
    if (!source || !ATTENDED.has(source)) throw new ConfigError('OpenCode models only run attended chats; pick an API-key model for background work.')
  }

  // ---- review: one generation on a shared, tool-less server. OpenCode takes no JSON schema, so the schema rides in the prompt and the answer is checked here.

  function revStop(): void {
    const r = rev
    rev = undefined
    if (!r) return
    clearTimeout(r.t)
    r.server.kill()
    try { fs.rmSync(r.dir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
  async function revServer(): Promise<NonNullable<typeof rev>> {
    if (!rev) {
      revBoot ??= boot('Follow the instructions in the message exactly.').then((x) => {
        const r = { server: x.server, api: x.api, dir: x.dir, cwd: x.cwd } as NonNullable<typeof rev>
        rev = r
        void x.server.exited.then(() => { if (rev === r) revStop() })
        return r
      }).finally(() => { revBoot = undefined })
      return revBoot
    }
    clearTimeout(rev.t)
    rev.t = setTimeout(revStop, REVIEW_IDLE_MS)
    rev.t.unref()
    return rev
  }

  async function review(req: ReviewRequest): Promise<unknown> {
    if (!deps.enabled()) throw new ConfigError(OFF)
    if (req.source === 'routine' || req.source === 'heartbeat') throw new ConfigError('OpenCode models only run attended chats; pick an API-key model for background work.')
    const ref = ocRef(req.model)
    if (!ref) throw new ConfigError(`"${req.model}" is not an OpenCode model.`)
    const stopper = new AbortController()
    const signal = AbortSignal.any([AbortSignal.timeout(REVIEW_MS), stopper.signal, ...(req.signal ? [req.signal] : [])])
    reviews.add(stopper)
    try {
      const r = await revServer()
      const prompt = `${req.system}\n\n${req.user}\n\nReply with ONLY one JSON object that matches this JSON schema. No prose, no code fences.\n${JSON.stringify(req.schema)}`
      // A session with empty history gives a stateless generation at a folder whose providers are loaded (the server-wide /experimental/generate has none); it is deleted right after.
      const made = await r.api.post<{ id: string }>('/api/session', { title: 'Boathouse review', agent: AGENT, location: { directory: r.cwd }, model: ref, permissions: botRules(SERVER) })
      try {
        const out = await Promise.race([
          r.api.post<{ text?: string }>(`/api/session/${made.id}/generate`, { prompt }),
          new Promise<never>((_, no) => signal.addEventListener('abort', () => no(signal.reason?.name === 'TimeoutError' ? new StreamStall(REVIEW_MS) : abortError()), { once: true })),
        ])
        return parseJson(String(out?.text ?? ''), req.schema)
      } finally { void r.api.del(`/api/session/${made.id}`).catch(() => undefined) }
    } catch (e) {
      if (e instanceof ConfigError || e instanceof ProviderError || e instanceof StreamStall || (e as Error)?.name === 'AbortError') throw e
      const m = e instanceof Error ? e.message : ''
      throw /auth|401|403/i.test(m) ? new ConfigError(`OpenCode could not sign in to the model provider. ${SIGN_IN_HINT}`) : new ProviderError('OpenCode', undefined, safeProviderText(m) || 'OpenCode review failed')
    } finally { reviews.delete(stopper) }
  }

  return {
    stream: async (req, h) => {
      gate(req.source)
      return lock(`${req.agentId}\0${req.sessionId}`, () => turn(req, h))
    },
    review,
    runsUnattended: (_model, source) => deps.enabled() && ATTENDED.has(source), // must agree with gate()
    stopAll() {
      let n = 0
      for (const s of new Set(sessions.values())) {
        if (!s.dead && !(s.owned && (s.busy || outstanding(s).length))) n++ // a run's turn is counted once, by the run
        if (s.waiter) settle(s, { error: abortError() }) // kill() alone would leave a turn with no abort signal waiting forever
        drop(s)
      }
      for (const a of reviews) { a.abort(); n++ }
      revStop()
      return n
    },
  }
}

/** The first JSON object in a model's answer (it may fence it or add a word), and a check that the schema's required keys are there. */
export function parseJson(raw: string, schema: Record<string, unknown>): unknown {
  const body = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  let j: unknown
  try { j = JSON.parse(body) } catch {
    const a = body.indexOf('{')
    const b = body.lastIndexOf('}')
    try { j = a >= 0 && b > a ? JSON.parse(body.slice(a, b + 1)) : undefined } catch { /* below */ }
  }
  const need = Array.isArray(schema.required) ? (schema.required as string[]) : []
  if (!j || typeof j !== 'object' || Array.isArray(j) || need.some((k) => !(k in (j as object)))) throw new ProviderError('OpenCode', undefined, 'OpenCode did not return the JSON that was asked for')
  return j
}
