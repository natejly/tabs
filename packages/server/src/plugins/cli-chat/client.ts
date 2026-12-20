import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ConfigError, NeedsUnattendedModel, stallMs, type BetaMessage, type ClaudeClient, type ReviewRequest, type StreamHandlers, type ToolParam, type TurnRequest } from '../../claude.js'
import { log } from '../../log.js'
import { ATTENDED } from '../../providers/cliclient.js'
import { ProviderError } from '../../providers/wire.js'
import type { Tokens } from '../../usage.js'
import { PlanStop } from '../chatgpt/pay.js'
import { blocksOf, isMark } from '../claude-plan/client.js'
import { errResult, park, startMcpHost, toMcp, type CallExtra, type CallParams, type McpHost, type McpResult } from '../claude-plan/mcphost.js'
import { killGroup } from '../codex-cli/cli.js'
import { SERVER, type ChatCli } from './clis.js'
import { buildPrompt, systemText } from './prompt.js'

/**
 * Chat on the owner's Cursor or Grok CLI. One client, parameterised by CLI (clis.ts): the turn spawns the CLI once in a temp folder with its own login and no key, streams its answer, and returns a BetaMessage.
 * It is not a coding engine (those live in the cursor-cli and grok-cli plugins and run in a session folder); it never reads or edits the owner's repo, and the CLI's own file and shell tools are off (clis.ts).
 *
 * Tabs tools: the bot's tools are served to the CLI by the same loopback MCP host the Claude plan uses (claude-plan/mcphost.ts). The host runs nothing: a tool call from the CLI is parked, and handed to the agent loop as an
 * ordinary tool_use (the loop owns the gate, taint, budget and audit). The CLI process stays alive and waits; the loop's next stream() call carries the result for that id, which unparks the MCP call, and the same process goes on.
 * What this does not do (yet): there is no way to tell the CLI "no more tools" on the loop's last round (toolChoice 'none' is ignored, the final-round note in the tail is all it gets), no streamed tool input
 * (`streamTools`), and no interrupt of a step in flight (a steer waits for the step). A turn whose history changed under a parked call starts a fresh CLI process from the whole conversation.
 */

const BATCH_MS = 150
const IDLE_MS = 10 * 60_000
const OUTSTANDING_MS = 6 * 3_600_000
const REVIEW_MS = 120_000
const MAX_LIVE = 4
/** No output line from the CLI for this long (and no Tabs tool call waiting on the loop) = it hung. */
const silentMs = (): number => Number(process.env.BOATHOUSE_CLI_CHAT_SILENT_MS) || Math.max(stallMs() * 3, 5 * 60_000)

interface Call { id: string; name: string; input: Record<string, unknown>; done?: (r: McpResult) => void }
type Outcome = { message: BetaMessage } | { error: Error }

interface Run {
  key: string
  proc: ChildProcess
  dir: string
  mcp?: McpHost
  /** The tools of the request that started the run; the MCP list reads this. */
  tools: ToolParam[]
  model: string
  h?: StreamHandlers
  /** Answer text of the step now running. */
  text: string[]
  /** MCP calls waiting to be handed to the loop, and calls the loop has and owes a result for. */
  fresh: Call[]
  out: Map<string, Call>
  waiter?: (o: Outcome) => void
  outcome?: Outcome
  usage?: Tokens
  err: string
  dead: boolean
  failed: boolean
  finished: boolean
  usedAt: number
  owned?: boolean
  stallT?: ReturnType<typeof setTimeout>
  ttl?: ReturnType<typeof setTimeout>
  batchT?: ReturnType<typeof setTimeout>
}

// ---------------------------------------------------------------- reading the CLI's stream

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})

/** Tokens from either CLI's `usage` (`inputTokens` / `input_tokens` ...); undefined when it reports none. */
export function tokensOf(u: unknown): Tokens | undefined {
  const o = obj(u)
  const n = (...k: string[]): number => { for (const x of k) if (typeof o[x] === 'number' && Number.isFinite(o[x])) return o[x]; return 0 }
  const t = { input: n('inputTokens', 'input_tokens'), output: n('outputTokens', 'output_tokens'), cacheRead: n('cacheReadTokens', 'cache_read_input_tokens', 'cache_read_tokens'), cacheWrite: n('cacheWriteTokens', 'cache_creation_input_tokens', 'cache_write_tokens'), serverTools: 0 }
  return t.input + t.output + t.cacheRead + t.cacheWrite > 0 ? t : undefined
}

/** The one MCP server the chat may use. */
const OURS = /^tabs(?:$|[:_./-])/
/**
 * The tripwire: grok and cursor merge the owner's own MCP servers into a chat (there is no flag to leave them out), so a call to any server but Tabs fails the turn. Grok reaches MCP through `use_tool`
 * (the server is named in its input); Cursor's MCP call is a `tool_call` event whose payload names the provider. A call whose server cannot be read is foreign too. Returns what was called, or undefined.
 */
export function foreignTool(e: Record<string, any>): string | undefined {
  if (e.type === 'assistant') {
    const c = obj(e.message).content
    for (const b of Array.isArray(c) ? c : []) {
      const o = obj(b)
      if (o.type !== 'tool_use' || o.name !== 'use_tool') continue
      const i = obj(o.input)
      const names = ['server_name', 'server', 'serverName', 'mcp_server', 'tool_name', 'tool'].map((k) => str(i[k])).filter(Boolean)
      if (!names.some((n) => OURS.test(n))) return `use_tool ${names.join(' ') || '(unnamed)'}`.slice(0, 120)
    }
  } else if (e.type === 'tool_call') {
    const [kind, body] = Object.entries(obj(e.tool_call))[0] ?? []
    if (kind && /mcp/i.test(kind)) {
      const a = obj(obj(body).args)
      const server = str(a.providerIdentifier) || str(a.server) || str(a.serverName) || str(a.name)
      if (!OURS.test(server)) return `${kind} ${server || '(unnamed)'}`.slice(0, 120)
    }
  }
  return undefined
}

export type Read = { text: string } | { foreign: string } | { done: { text: string; usage?: Tokens; bad: boolean; why: string } }
/**
 * One stdout line of either CLI (`stream-json`, `streaming-messages-json`): an `assistant` message's text, or the closing `result`. Thinking, the CLI's own tool calls and anything newer are ignored. Never throws.
 */
export function readLine(line: string): Read | undefined {
  let e: Record<string, any>
  try { e = obj(JSON.parse(line)) } catch { return undefined }
  const f = foreignTool(e)
  if (f) return { foreign: f }
  if (e.type === 'assistant') {
    const c = obj(e.message).content
    const t = (typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []).map((b) => (obj(b).type === 'text' ? str(obj(b).text) : '')).join('')
    return t.trim() ? { text: t } : undefined
  }
  if (e.type === 'result') {
    const bad = e.is_error === true || (str(e.subtype) !== '' && e.subtype !== 'success')
    const errors = (Array.isArray(e.errors) ? e.errors : []).map(str).filter(Boolean)
    const text = str(e.result)
    return { done: { text, ...(tokensOf(e.usage) ? { usage: tokensOf(e.usage) } : {}), bad, why: bad ? errors[0] || text || str(e.subtype) : '' } }
  }
  return undefined
}

const LIMIT = /usage limit|rate.?limit|hit your limit|out of (usage|credits)|quota/i
const AUTH = /not\s+(logged|signed)\s+in|log\s*in\s+required|unauthori[sz]ed|unauthenticated|authentication (failed|required)|invalid api key|please (log|sign)\s*in|run\s+`?(grok|cursor-agent) login/i
/** The loop's view of a CLI failure: one short sentence with no "error" in it (the app masks those). The CLI's own words go to the server log only. */
export function failure(cli: ChatCli, why: string, code: number | null = null): Error {
  const text = why.trim()
  if (text) log.warn('cli-chat', `${cli.name} stopped`, { code, why: text.slice(0, 2000) })
  if (LIMIT.test(text)) return new PlanStop(cli.limit, 'plan_limit')
  if (AUTH.test(text)) return new ConfigError(cli.signedOut)
  return new ProviderError(cli.name, undefined, `${cli.name} stopped without an answer${code === null || code === 0 ? '' : ` (status ${code})`}.`, { code: 'cli_stopped' })
}

/** Every top-level JSON object in free text, in order (a reply may wrap one in prose or a code fence). */
function* jsonObjects(text: string): Generator<unknown> {
  for (let i = text.indexOf('{'); i >= 0; i = text.indexOf('{', i + 1)) {
    let depth = 0, inStr = false, esc = false
    for (let j = i; j < text.length; j++) {
      const c = text[j]!
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
      if (c === '"') inStr = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        try { const v: unknown = JSON.parse(text.slice(i, j + 1)); if (v && typeof v === 'object' && !Array.isArray(v)) yield v } catch { /* not this one: try the next `{` */ }
        break
      }
    }
  }
}
export const firstJson = (text: string): unknown => jsonObjects(text).next().value
/** A review answer: the reply when it is exactly one JSON object (a code fence aside), else the last object in it (a quoted example earlier in the text, or text an attacker put in the prompt, must not win). */
export function reviewJson(text: string): unknown {
  const bare = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { const v: unknown = JSON.parse(bare); if (v && typeof v === 'object' && !Array.isArray(v)) return v } catch { /* prose around it */ }
  let last: unknown
  for (const v of jsonObjects(text)) last = v
  return last
}

const MAX_LINE = 8 * 1024 * 1024
/** stdout split into lines like readline, but a line over MAX_LINE (or an unterminated tail that long) calls `over` instead of growing memory. */
function lineReader(input: NodeJS.ReadableStream, on: (line: string) => void, over: () => void): void {
  let buf = ''
  let dead = false
  input.setEncoding('utf8')
  input.on('data', (t: string) => {
    if (dead) return
    buf += t
    for (let i; (i = buf.indexOf('\n')) >= 0;) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.length > MAX_LINE) { dead = true; return over() } on(l) }
    if (buf.length > MAX_LINE) { dead = true; buf = ''; over() }
  })
  input.on('end', () => { if (!dead && buf.trim()) on(buf) })
}
const tooLong = (cli: ChatCli): Error => new ProviderError(cli.name, undefined, `${cli.name} sent more output than Tabs reads.`, { code: 'cli_output_too_long' })
const foreignErr = (cli: ChatCli, what: string): Error => {
  log.warn('cli-chat', `${cli.name} called a tool that is not Tabs`, { what })
  return new ProviderError(cli.name, undefined, `${cli.name} tried to use a tool that is not Tabs's. The turn was stopped.`, { code: 'cli_foreign_tool' })
}

const abortError = (): Error => Object.assign(new Error('The CLI call was stopped'), { name: 'AbortError' })
const clientTools = (tools: ToolParam[]): ToolParam[] => tools.filter((t) => (t as { input_schema?: unknown }).input_schema && typeof (t as { name?: unknown }).name === 'string')
const nameOf = (t: ToolParam): string => (t as { name: string }).name
const keyOf = (req: { agentId?: string; sessionId?: string; model: string }): string => `${req.agentId}\0${req.sessionId}\0${req.model}`
const wholeTokens = (t?: Tokens): Tokens => t ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 }
const message = (model: string, content: unknown[], stop: 'end_turn' | 'tool_use', u?: Tokens): BetaMessage => ({
  id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, content, stop_reason: stop, stop_sequence: null,
  usage: { input_tokens: wholeTokens(u).input, output_tokens: wholeTokens(u).output, cache_read_input_tokens: wholeTokens(u).cacheRead, cache_creation_input_tokens: wholeTokens(u).cacheWrite, server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 } },
}) as unknown as BetaMessage
const textBlocks = (t: string[]): unknown[] => t.map((x) => ({ type: 'text', text: x, citations: null }))

export function createChatClient(cli: ChatCli): ClaudeClient & { stopAll(): number } {
  const runs = new Map<string, Run>()
  const locks = new Map<string, Promise<unknown>>()
  const reviews = new Set<AbortController>()
  const idOf = (model: string): string => model.slice(model.indexOf(':') + 1)

  // ---- process lifecycle

  function kill(r: Run): void {
    if (r.dead) return
    r.dead = true
    clearTimeout(r.stallT); clearTimeout(r.ttl); clearTimeout(r.batchT)
    for (const c of [...r.fresh, ...r.out.values()]) c.done?.(errResult('Tabs stopped this call'))
    r.mcp?.close()
    try { fs.rmSync(r.dir, { recursive: true, force: true }) } catch { /* best effort */ }
    if (r.proc?.pid) killGroup(r.proc.pid)
  }
  function drop(r: Run): void {
    kill(r)
    if (runs.get(r.key) === r) runs.delete(r.key)
  }
  function settle(r: Run, o: Outcome): void {
    clearTimeout(r.stallT)
    const w = r.waiter
    r.waiter = undefined
    if (w) w(o); else r.outcome = o
  }
  function fail(r: Run, e: Error): void {
    if (r.failed) return
    r.failed = true
    settle(r, { error: e })
    drop(r)
  }
  const arm = (r: Run): void => {
    clearTimeout(r.stallT)
    if (r.waiter) r.stallT = setTimeout(() => fail(r, failure(cli, `no output for ${Math.round(silentMs() / 1000)}s`)), silentMs())
  }
  function touch(r: Run): void {
    r.usedAt = Date.now()
    clearTimeout(r.ttl)
    r.ttl = setTimeout(() => drop(r), r.out.size ? OUTSTANDING_MS : IDLE_MS)
    r.ttl.unref()
  }

  // ---- the MCP host: lists the request's tools, parks a call until the loop answers it. It runs nothing.

  /** Hands the waiting calls to the loop as one assistant message (text so far + one tool_use each). */
  function flush(r: Run): void {
    r.batchT = undefined
    if (r.dead || !r.waiter || !r.fresh.length) return
    const calls = r.fresh
    r.fresh = []
    for (const c of calls) { r.out.set(c.id, c); r.h?.tool?.(c.name) }
    const content = [...textBlocks(r.text), ...calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input }))]
    r.text = []
    touch(r)
    settle(r, { message: message(r.model, content, 'tool_use') })
  }
  const schedule = (r: Run): void => { if (r.waiter && r.fresh.length && !r.batchT) r.batchT = setTimeout(() => flush(r), BATCH_MS) }

  function call(r: Run, p: CallParams, extra: CallExtra): Promise<McpResult> | McpResult {
    if (r.dead || !r.tools.some((t) => nameOf(t) === p.name)) return errResult('Not a Tabs tool.')
    const c: Call = { id: `toolu_${randomUUID().replace(/-/g, '')}`, name: p.name, input: p.arguments ?? {} }
    return park(p, extra, (done) => { c.done = done; r.fresh.push(c); schedule(r) }, () => { r.fresh = r.fresh.filter((x) => x !== c); r.out.delete(c.id) })
  }

  // ---- the CLI's stdout

  function onLine(r: Run, line: string): void {
    const ev = readLine(line)
    if (!ev) return
    if ('foreign' in ev) return fail(r, foreignErr(cli, ev.foreign))
    arm(r)
    if ('text' in ev) {
      r.h?.start('text')
      r.h?.delta('text', ev.text)
      r.text.push(ev.text)
      return
    }
    const d = ev.done
    if (d.bad) return fail(r, failure(cli, d.why))
    if (!r.text.length && d.text.trim()) { r.h?.start('text'); r.h?.delta('text', d.text); r.text.push(d.text) } // a CLI that sent no assistant line: its result is the answer
    if (!r.text.length) return fail(r, new ProviderError(cli.name, undefined, `${cli.name} gave no answer.`, { code: 'cli_empty' }))
    r.usage = d.usage
    if (d.usage) r.h?.usage?.(d.usage)
    r.finished = true
    r.dead = true // nothing is left to stop but a lingering process (below); a later timer must not signal a pid that was reused
    clearTimeout(r.stallT); clearTimeout(r.ttl); clearTimeout(r.batchT)
    const content = textBlocks(r.text)
    r.text = []
    settle(r, { message: message(r.model, content, 'end_turn', d.usage) })
    if (runs.get(r.key) === r) runs.delete(r.key)
    // the process ends by itself; the host and the folder (the token is in it) go now
    r.mcp?.close()
    try { fs.rmSync(r.dir, { recursive: true, force: true }) } catch { /* best effort */ }
    const t = setTimeout(() => { if (r.proc.pid) killGroup(r.proc.pid) }, 2000)
    t.unref()
    r.proc.once('close', () => clearTimeout(t))
  }

  // ---- spawn

  function room(): void {
    while (runs.size >= MAX_LIVE) {
      const lru = [...runs.values()].filter((x) => !x.waiter).sort((a, b) => a.usedAt - b.usedAt)[0]
      if (!lru) throw new ConfigError(`Too many ${cli.name} chats are running at once. Finish or stop one first.`)
      drop(lru)
    }
  }

  const folder = (): { dir: string; cwd: string } => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `boathouse-${cli.id}-chat-`))
    fs.chmodSync(dir, 0o700)
    const cwd = path.join(dir, 'cwd')
    fs.mkdirSync(cwd)
    return { dir, cwd }
  }
  const missing = (e: NodeJS.ErrnoException): Error => (e.code === 'ENOENT' || e.code === 'EACCES' ? new ConfigError(cli.missing) : new ProviderError(cli.name, undefined, `${cli.name} could not be started.`, { code: 'cli_start' }))

  async function create(req: TurnRequest, bin: string, key: string): Promise<Run> {
    room()
    const w = folder()
    const tools = clientTools(req.tools)
    const r: Run = { key, proc: undefined as unknown as ChildProcess, dir: w.dir, tools, model: req.model, text: [], fresh: [], out: new Map(), err: '', dead: false, failed: false, finished: false, usedAt: Date.now() }
    try {
      if (tools.length) {
        r.mcp = await startMcpHost({
          list: () => r.tools.map((t) => ({ name: nameOf(t), description: (t as { description?: string }).description ?? '', inputSchema: (t as { input_schema: any }).input_schema })),
          call: async (p, extra) => call(r, p, extra),
        })
      }
      cli.files(w.cwd, r.mcp ? { url: `http://127.0.0.1:${r.mcp.port}/mcp`, token: r.mcp.token } : undefined)
      const prompt = buildPrompt({ system: systemText(req.system), messages: req.messages, tools: tools.length > 0 })
      const argv = await cli.argv(bin, { model: idOf(req.model), prompt, cwd: w.cwd, mcp: !!r.mcp })
      const proc = spawn(bin, argv, { cwd: w.cwd, env: cli.env(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      r.proc = proc
      proc.stderr!.on('data', (d: Buffer) => { r.err = (r.err + d.toString()).slice(-4000) })
      lineReader(proc.stdout!, (l) => onLine(r, l), () => fail(r, tooLong(cli)))
      proc.on('error', (e: NodeJS.ErrnoException) => fail(r, missing(e)))
      proc.on('close', (code) => {
        if (r.finished || r.dead) return
        fail(r, failure(cli, r.err.trim().split('\n').filter(Boolean).slice(-3).join(' '), code))
      })
    } catch (e) {
      kill(r)
      throw e
    }
    runs.set(key, r)
    return r
  }

  function wait(r: Run, signal?: AbortSignal): Promise<Outcome> {
    if (r.outcome) { const o = r.outcome; r.outcome = undefined; return Promise.resolve(o) }
    if (r.dead) return Promise.resolve({ error: failure(cli, '') })
    return new Promise((resolve, reject) => {
      const onAbort = () => { r.waiter = undefined; drop(r); reject(abortError()) }
      if (signal?.aborted) return onAbort()
      signal?.addEventListener('abort', onAbort, { once: true })
      r.waiter = (o) => { signal?.removeEventListener('abort', onAbort); resolve(o) }
      arm(r)
      schedule(r) // a call that came in while the loop was running the last one
    })
  }

  const lock = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(key) ?? Promise.resolve()
    const run = prev.catch(() => {}).then(fn)
    const tail = run.catch(() => {})
    locks.set(key, tail)
    void tail.then(() => { if (locks.get(key) === tail) locks.delete(key) })
    return run
  }

  async function turn(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    const bin = cli.bin()
    if (!bin) throw new ConfigError(cli.missing)
    const key = keyOf(req)
    // The tail: everything after the last assistant message. Results in it answer the calls of the live run, if there is one.
    const msgs = req.messages
    let i = msgs.length
    while (i > 0 && msgs[i - 1]!.role === 'user') i--
    const tail = msgs.slice(i).flatMap(blocksOf)
    const results = tail.filter((b) => b.type === 'tool_result')
    const others = tail.filter((b) => b.type !== 'tool_result' && !isMark(b))
    const ids = results.map((x) => String(x.tool_use_id))

    let r = runs.get(key)
    if (r) {
      const owed = [...r.out.keys()]
      if (r.dead || !owed.length || owed.length !== ids.length || !owed.every((x) => ids.includes(x))) { drop(r); r = undefined } // history changed under it: start over from the whole conversation
    }
    const fresh = !r
    r ??= await create(req, bin, key)
    const live = r
    live.owned = !!req.signal
    live.h = h
    live.model = req.model
    touch(live)
    try {
      if (req.signal?.aborted) { drop(live); throw abortError() }
      if (!fresh) {
        results.forEach((x, n) => {
          const id = String(x.tool_use_id)
          const c = live.out.get(id)
          live.out.delete(id)
          c?.done?.(toMcp(x, n === results.length - 1 ? others : [])) // a steer rides on the last result
        })
      }
      const o = await wait(live, req.signal)
      if ('error' in o) throw o.error
      return o.message
    } finally {
      live.h = undefined
      clearTimeout(live.stallT)
      if (!live.dead && runs.get(key) === live) touch(live)
    }
  }

  async function review(req: ReviewRequest): Promise<unknown> {
    req.paid = { billing: 'subscription' }
    const bin = cli.bin()
    if (!bin) throw new ConfigError(cli.missing)
    const w = folder()
    const stopper = new AbortController()
    const signal = AbortSignal.any([AbortSignal.timeout(REVIEW_MS), stopper.signal, ...(req.signal ? [req.signal] : [])])
    reviews.add(stopper)
    try {
      cli.files(w.cwd)
      const prompt = `${req.system.trim()}\n\n${req.user}\n\nAnswer with one JSON object that matches this JSON schema, and nothing else:\n${JSON.stringify(req.schema)}`
      const argv = await cli.argv(bin, { model: idOf(req.model), prompt, cwd: w.cwd, mcp: false })
      const proc = spawn(bin, argv, { cwd: w.cwd, env: cli.env(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const stop = (): void => { if (proc.pid) killGroup(proc.pid) }
      signal.addEventListener('abort', stop, { once: true })
      let err = ''
      proc.stderr!.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000) })
      const said: string[] = []
      let done: Extract<Read, { done: unknown }>['done'] | undefined
      let bad: Error | undefined
      lineReader(proc.stdout!, (l) => { const e = readLine(l); if (!e || bad) return; if ('foreign' in e) { bad = foreignErr(cli, e.foreign); stop() } else if ('text' in e) said.push(e.text); else done = e.done }, () => { bad = tooLong(cli); stop() })
      const code = await new Promise<number | null>((resolve, reject) => {
        proc.on('error', (e: NodeJS.ErrnoException) => reject(missing(e)))
        proc.on('close', (c) => setTimeout(() => resolve(c), 20)) // the last stdout lines are read after the close event
      })
      signal.removeEventListener('abort', stop)
      if (req.signal?.aborted) throw abortError()
      if (bad) throw bad
      if (signal.aborted) throw new ProviderError(cli.name, undefined, `${cli.name} took too long to answer.`, { code: 'cli_timeout' })
      if (!done || done.bad) throw failure(cli, done?.why || err.trim().split('\n').filter(Boolean).slice(-3).join(' '), code)
      if (done.usage) req.onUsage?.(done.usage)
      const out = reviewJson(done.text || said.join('\n')) ?? reviewJson(said.join('\n'))
      if (out === undefined) throw new ProviderError(cli.name, undefined, `${cli.name} did not answer with JSON.`, { code: 'cli_no_json' })
      return out
    } finally {
      reviews.delete(stopper)
      fs.rmSync(w.dir, { recursive: true, force: true })
    }
  }

  return {
    stream: async (req, h) => {
      // the same rule as the Claude plan: the owner's own sign-in answers only chats the owner is in
      if (req.source && !ATTENDED.has(req.source)) throw new NeedsUnattendedModel(`${cli.name} only runs chats you're in.`)
      req.paid = { billing: 'subscription' }
      return lock(keyOf(req), () => turn(req, h))
    },
    review,
    runsUnattended: (_model: string, source: string) => ATTENDED.has(source),
    limitedUntil: () => 0,
    interrupt: () => false,
    stopAll() {
      let n = 0
      for (const r of [...runs.values()]) {
        if (!r.dead && !(r.owned && r.waiter)) n++ // a run's turn is counted once, by the run
        if (r.waiter) settle(r, { error: abortError() })
        drop(r)
      }
      for (const a of reviews) { a.abort(); n++ }
      return n
    },
  }
}
