import { randomUUID } from 'node:crypto'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import type { Rec } from '../claude-code/store.js'
import { connectedProviders, ocApi, OcError, type OcApi, type OcEvent } from './api.js'
import { NOT_INSTALLED, resolveOpenCode, SIGN_IN_HINT, SIGNED_OUT, startServer, type Server } from './cli.js'
import { mapModel, pickListed } from './models.js'
import { claudeInput, claudeName, sessionRules, toGateCall, type Asked, type Call } from './perm.js'


/** An async queue the generator side reads: events are pushed from the stream, the runner pulls them as an SDK message stream. */
export class Chan<T> {
  private q: T[] = []
  private waiting: { resolve: (r: IteratorResult<T>) => void; reject: (e: unknown) => void }[] = []
  private err: { e: unknown } | undefined
  private done = false
  push(v: T): void {
    if (this.done) return
    const w = this.waiting.shift()
    if (w) w.resolve({ value: v, done: false })
    else this.q.push(v)
  }
  fail(e: unknown): void {
    if (this.done) return
    this.done = true
    const w = this.waiting.shift()
    if (w) w.reject(e)
    else this.err = { e }
    for (const x of this.waiting.splice(0)) x.resolve({ value: undefined, done: true })
  }
  close(): void {
    this.done = true
    for (const w of this.waiting.splice(0)) w.resolve({ value: undefined, done: true })
  }
  next(): Promise<IteratorResult<T>> {
    if (this.q.length) return Promise.resolve({ value: this.q.shift()!, done: false })
    if (this.err) { const { e } = this.err; this.err = undefined; return Promise.reject(e) }
    if (this.done) return Promise.resolve({ value: undefined, done: true })
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }))
  }
}

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') : '')
/** The user messages the runner pushes carry the text; OpenCode takes plain text. */
const promptText = (m: SDKUserMessage): string => text(m.message.content)

/** A provider failure's text; an auth failure also says how to sign in. */
const failure = (e: { type?: string; message?: string } | undefined): string => {
  const msg = e?.message || e?.type || 'OpenCode failed'
  return /auth/i.test(e?.type ?? '') ? `${msg}. ${SIGN_IN_HINT}` : msg
}

/** Boathouse's own browser server (browsermcp.ts names it). OpenCode names an MCP tool `<server>_<tool>`, which perm.ts claudeName turns into `mcp__boathouse__boathouse_browser`: the name prompts.ask lets through, only while this session's own host is live. */
const BROWSER = 'boathouse'
const BROWSER_PREFIX = `mcp__${BROWSER}__`
/** How long a call may wait through the owner's card before OpenCode gives up on it (as the Bot backend, client.ts). */
const EXEC_TIMEOUT_MS = 6 * 3_600_000
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Test seam: where the CLI is looked up (the production resolver reads the settings override). */
export const deps = { resolve: resolveOpenCode, start: startServer }

/**
 * The OpenCode engine as an SDK-shaped query: an async stream of SDK messages the runner already understands, built from one `opencode serve` per session.
 * Every permission OpenCode asks about goes to `options.canUseTool` (the approval gate); nothing is answered any other way, and the session is created so that
 * OpenCode itself allows nothing (perm.ts `sessionRules`).
 */
export function openCodeQuery(ctx: Ctx, rec: Rec, { prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query {
  const out = new Chan<SDKMessage>()
  const sse = new AbortController()
  const cwd = options.cwd ?? rec.cwd
  const asks = new Map<string, AbortController>() // gate decisions in flight, by OpenCode permission id
  const calls = new Map<string, Call>()
  const names = new Map<string, string>()
  const answered = new Set<string>()
  const approved = new Map<string, string>() // tool call id -> the gate call the owner allowed, so a call that asks twice (folder, then tool) shows one card
  let api: OcApi | undefined
  let server: Server | undefined
  let sid = ''
  let closed = false
  let cost = 0
  let turnAt = Date.now()
  let lastText = ''
  let budgetHit = false
  let interrupting = false
  let oursOn = false // our `boathouse` MCP server is in this OpenCode (else a tool that looks like ours is the owner's own server's)

  const msg = (m: Record<string, unknown>): void => out.push({ uuid: randomUUID(), session_id: sid, ...m } as unknown as SDKMessage)
  const assistant = (block: Record<string, unknown>): void => msg({ type: 'assistant', parent_tool_use_id: null, message: { id: randomUUID(), type: 'message', role: 'assistant', model: rec.model ?? 'opencode', content: [block], stop_reason: null, usage: {} } })
  const result = (o: { subtype: string; error?: string; empty?: boolean }): void => {
    msg({ type: 'result', subtype: o.subtype, is_error: false, ...(o.error ? { errors: [o.error] } : {}), result: lastText, num_turns: o.empty ? 0 : 1, total_cost_usd: o.empty ? 0 : cost, duration_ms: Date.now() - turnAt, modelUsage: {}, usage: {} })
    lastText = ''
  }
  /** Everything that holds a process or a socket: the server (SIGKILL: it and the commands it started), the event stream, the gate decisions in flight. */
  const teardown = (): void => {
    sse.abort()
    for (const c of asks.values()) c.abort()
    server?.kill()
  }
  const fail = (e: unknown): void => { if (closed) return; closed = true; out.fail(e instanceof Error ? e : new Error(errMsg(e))); teardown() } // the runner does not close a query that threw: its server must not outlive it

  /** Only OUR browser server may carry the exact name the early allow matches; a same-named tool when ours was not added is gated under another one, so it gets the normal card. */
  const named = (g: { toolName: string; input: Record<string, unknown> }): { toolName: string; input: Record<string, unknown> } => (oursOn || !g.toolName.startsWith(BROWSER_PREFIX) ? g : { ...g, toolName: `mcp__${BROWSER}(owner)__${g.toolName.slice(BROWSER_PREFIX.length)}` })

  /**
   * Adds Boathouse's browser (browsermcp.ts) to this OpenCode: `PUT /api/experimental/mcp/boathouse` with the bearer in the request body, as the Bot backend does (client.ts), so the token is never in argv or a config file.
   * Not added (the session runs without the browser) when the API cannot say which servers exist, when the owner's OpenCode already has a server whose name starts with `boathouse`, or when OpenCode does not connect to ours.
   */
  async function addBrowser(): Promise<boolean> {
    const bs = options.mcpServers?.[BROWSER] as { url?: string; headers?: Record<string, string> } | undefined // what the runner built for this spawn (browsermcp.ts sdkServers): the header names the env var that holds the bearer
    if (!bs?.url || !api) return false
    type Listed = { name: string; status?: { status?: string } }[]
    try {
      const have = await api.get<Listed>('/api/mcp', cwd).catch(() => undefined)
      if (!have || have.some((m) => m.name.startsWith(BROWSER))) return false // any name starting with ours: tool names are `<server>_<tool>` split at the first `_`, so an owner server `boathouse_boathouse` with a tool `browser` would collide
      const headers = Object.fromEntries(Object.entries(bs.headers ?? {}).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, n: string) => options.env?.[n] ?? '')]))
      await api.put(`/api/experimental/mcp/${BROWSER}`, { config: { type: 'remote', url: bs.url, headers, codemode: false, timeout: { execution: EXEC_TIMEOUT_MS } } }, cwd)
      for (let n = 0; n <= 100; n++) {
        const st = ((await api.get<Listed>('/api/mcp', cwd).catch(() => [])) ?? []).find((m) => m.name === BROWSER)?.status?.status
        if (st === 'connected') { await sleep(300); return !closed } // connected a moment before its tools reach the model (client.ts MCP_SETTLE_MS)
        if (st === 'failed' || closed) return false
        await sleep(150)
      }
    } catch (e) { options.stderr?.(`OpenCode: Boathouse's browser was not added (${errMsg(e)})\n`) }
    return false
  }

  async function permit(a: Asked): Promise<void> {
    if (!api || answered.has(a.id)) return
    answered.add(a.id)
    const reply = (decision: 'once' | 'reject', message?: string): Promise<unknown> => api!.post(`/api/session/${a.sessionID}/permission/${a.id}/reply`, { decision, ...(message ? { message } : {}) }).catch(() => undefined) // gone (interrupted, closed): nothing to answer
    if (a.sessionID !== sid) return void (await reply('reject', 'Boathouse does not run this session.')) // a child session we never asked for: never allowed
    const callId = a.source?.id
    const g = named(toGateCall(cwd, a, callId ? calls.get(callId) : undefined))
    const key = JSON.stringify(g)
    if (callId && approved.get(callId) === key) return void (await reply('once')) // the same call, already allowed at the gate
    const ctl = new AbortController()
    asks.set(a.id, ctl)
    let verdict: { behavior: 'allow' } | { behavior: 'deny'; message: string }
    try { verdict = (await options.canUseTool!(g.toolName, g.input, { signal: ctl.signal, toolUseID: callId ?? a.id, suggestions: [] } as never)) as typeof verdict } catch (e) { verdict = { behavior: 'deny', message: `Boathouse could not decide: ${errMsg(e)}` } }
    asks.delete(a.id)
    if (closed) return
    if (verdict.behavior === 'allow') { if (callId) approved.set(callId, key); await reply('once') }
    else await reply('reject', (verdict as { message?: string }).message || 'Denied by Boathouse.') // with a message the run goes on and the model reads why
  }

  function onEvent(ev: OcEvent): void {
    const d = ev.data ?? {}
    if (ev.type === 'permission.asked') return void permit(d as Asked)
    if (d.sessionID !== sid) return
    switch (ev.type) {
      case 'session.execution.started': turnAt = Date.now(); interrupting = false; break
      case 'session.tool.input.started': names.set(d.id, d.name); break
      case 'session.tool.called': {
        const name = names.get(d.id) ?? d.name ?? 'tool'
        const input = (d.input && typeof d.input === 'object' ? d.input : {}) as Record<string, unknown>
        calls.set(d.id, { name, input })
        assistant({ type: 'tool_use', id: d.id, name: claudeName(name), input: claudeInput(cwd, name, input) })
        break
      }
      case 'session.tool.success': msg({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: d.id, content: text(d.content), is_error: false }] } }); break
      case 'session.tool.failed': msg({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: d.id, content: d.error?.message ?? 'The tool failed', is_error: true }] } }); break
      case 'session.text.ended': if (typeof d.text === 'string' && d.text.trim()) { lastText = d.text; assistant({ type: 'text', text: d.text }) } break
      case 'session.retry.scheduled': options.stderr?.(`OpenCode: ${d.error?.message ?? 'provider error'}; retrying (attempt ${d.attempt ?? '?'})\n`); break
      case 'session.usage.updated': {
        cost = typeof d.cost === 'number' ? d.cost : cost
        const t = d.tokens ?? {}
        rec.tokens = { input: t.input ?? 0, output: (t.output ?? 0) + (t.reasoning ?? 0), cacheRead: t.cache?.read ?? 0, cacheWrite: t.cache?.write ?? 0 } // tokens only: no ctx.usage.record, the billing source is the owner's own OpenCode login
        if (options.maxBudgetUsd && cost > options.maxBudgetUsd && !budgetHit) { budgetHit = true; void interrupt() }
        break
      }
      case 'session.execution.succeeded': result({ subtype: 'success' }); break
      case 'session.execution.failed': result({ subtype: 'error_during_execution', error: failure(d.error) }); break
      case 'session.execution.interrupted': budgetHit ? result({ subtype: 'error_max_budget_usd' }) : result({ subtype: 'error_during_execution', empty: true }); break // the owner's own interrupt: the runner reads it as one
    }
  }

  async function pumpEvents(connected: () => void): Promise<void> {
    for (let fails = 0; !closed;) {
      try {
        for await (const ev of api!.events(sse.signal)) {
          fails = 0
          if (ev.type === 'server.connected') connected()
          else try { onEvent(ev) } catch (e) { options.stderr?.(`OpenCode event failed: ${errMsg(e)}\n`) }
        }
      } catch (e) { if (closed) return; options.stderr?.(`OpenCode event stream: ${errMsg(e)}\n`) }
      if (closed) return
      if (++fails > 5) return fail(new Error('Lost the connection to OpenCode'))
      await new Promise((r) => setTimeout(r, 300 * fails))
      // Events during a drop are missed (the stream is volatile by contract): ask again for any permission that is waiting. A missed turn end is caught by the runner's stall watchdog.
      try { for (const p of (await api!.get<Asked[]>(`/api/session/${sid}/permission`)) ?? []) void permit(p) } catch { /* next round */ }
    }
  }

  async function boot(): Promise<void> {
    const bin = deps.resolve()
    if (!bin) throw new Error(NOT_INSTALLED)
    server = await deps.start(bin, cwd, options.env ?? process.env, { onStderr: options.stderr })
    if (closed) return void server.kill() // Stop (or a failure) came while it was starting: teardown ran before there was a server to kill
    rec.pid = server.pid
    void server.exited.then((code) => fail(new Error(`OpenCode exited unexpectedly (status ${code})`)))
    api = ocApi(server.url, server.password)
    const info = await api.get<{ version?: string }>('/api/info')
    if (!/^2\./.test(info.version ?? '')) throw new Error(`Boathouse needs OpenCode 2.x (this is ${info.version ?? 'unknown'}). Run \`opencode upgrade\`.`)
    let up!: () => void
    const connected = new Promise<void>((r) => (up = r))
    void pumpEvents(up)
    await Promise.race([connected, new Promise((_, rej) => setTimeout(() => rej(new Error('OpenCode did not open its event stream')), 10_000))])

    // Signed in? OpenCode's free public provider (`opencode`) does not count: the owner asked for a real sign-in.
    if (!(await connectedProviders(api, cwd)).length) throw new Error(SIGNED_OUT)
    // "Always allow" answers saved in OpenCode skip the ask rules, so they would skip us: refuse to run next to any.
    const saved = (await api.get<unknown[]>('/api/permission/saved', cwd)) ?? []
    if (saved.length) throw new Error(`OpenCode has ${saved.length} saved "always allow" approval${saved.length > 1 ? 's' : ''} for this folder. They would bypass Boathouse's approvals, so the session did not start. Clear them in Settings > Models > OpenCode, then Resume.`)

    const models = (await api.get<{ providerID: string; id: string; enabled?: boolean }[]>('/api/model', cwd)) ?? []
    const dflt = await api.get<{ providerID: string; id: string } | null>('/api/model/default', cwd).catch(() => null)
    const want = mapModel(options.model) ?? mapModel(ctx.agents.get(rec.agentId)?.model)
    const pick = pickListed(models, want, dflt ? { providerID: dflt.providerID, id: dflt.id } : undefined)
    if (!pick.ref) throw new Error('OpenCode has no model to use. Connect a provider with `opencode auth login` in Terminal.')
    if (want && !pick.fromBot) options.stderr?.(`OpenCode does not offer ${want.providerID}/${want.id}; using its default ${pick.ref.providerID}/${pick.ref.id}\n`)

    oursOn = await addBrowser() // before the session exists: a first turn that races the server's tools would run without them
    if (options.resume) {
      const s = await api.get<{ id: string; permissions?: { action: string; resource: string; effect: string }[] }>(`/api/session/${options.resume}`, cwd).catch((e) => { throw e instanceof OcError && e.status === 404 ? new Error('That OpenCode session no longer exists in OpenCode. Start a new session.') : e })
      const p = s.permissions ?? []
      if (p[0]?.action !== '*' || p[0]?.effect !== 'ask' || !p.some((r) => r.action === 'execute' && r.effect === 'deny')) throw new Error('That OpenCode session was not created by Boathouse (its permission rules differ), so it cannot be resumed here.')
      sid = s.id
    } else {
      const s = await api.post<{ id: string }>('/api/session', { title: rec.title.slice(0, 80), location: { directory: cwd }, model: { providerID: pick.ref.providerID, id: pick.ref.id }, permissions: sessionRules(options.disallowedTools) })
      sid = s.id
    }
    msg({ type: 'system', subtype: 'init', model: `${pick.ref.providerID}/${pick.ref.id}`, cwd, tools: [], mcp_servers: [], apiKeySource: 'none', permissionMode: 'default' })
    for (const p of (await api.get<Asked[]>(`/api/session/${sid}/permission`).catch(() => [])) ?? []) void permit(p)
    for await (const m of prompt) {
      if (closed) return
      await api.post(`/api/session/${sid}/prompt`, { text: promptText(m), ...(m.priority === 'next' ? { delivery: 'queue' } : {}) })
    }
  }

  async function interrupt(): Promise<void> {
    if (!api || !sid || interrupting) return
    interrupting = true
    for (const c of asks.values()) c.abort()
    await api.post(`/api/session/${sid}/interrupt`).catch(() => undefined)
  }
  function close(): void {
    if (closed) return
    closed = true
    teardown()
    out.close()
  }

  options.abortController?.signal.addEventListener('abort', close)
  void boot().catch((e) => fail(e))
  const q = { next: () => out.next(), return: async () => (close(), { value: undefined, done: true as const }), throw: async (e: unknown) => (close(), Promise.reject(e)), [Symbol.asyncIterator]() { return this }, interrupt, close } as unknown as Query
  return q
}
