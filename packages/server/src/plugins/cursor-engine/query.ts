import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ConfigError, NeedsUnattendedModel } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { dangerHit } from '../../gateapi.js'
import { errMsg } from '../../util.js'
import { toCursorMessage } from '../claude-code/attachmap.js'
import { cursorBlocked } from '../claude-code/sandboxfix.js'
import type { Rec } from '../claude-code/store.js'
import { Chan } from '../codex-cli/chan.js'
import { HOOK, NOT_INSTALLED, parseLine, realHome, resolveNode, resolveSdk, sandboxHelper, SIGNED_OUT, startWorker, type Worker } from './cli.js'
import { homeFingerprint, hookCalls, prepareHome, startHookServer, type GateCall, type HookServer } from './hooks.js'

export const ATTENDED_ONLY = 'Cursor runs on your own Cursor sign-in, so it only runs chats you are in. Pick another coding engine for background work.'
export const TAINTED = 'This session read content from outside (a web page, a file or a message), and Tabs cannot prove it can make Cursor ask before its commands run, so Cursor will not run it. Use another coding engine for this.'
/** How long a tool event may be seen before its hook ask: the SDK may announce a tool first. Past this with no matching allowed ask, the gate is not in the path. */
export const CANARY_WAIT_MS = 2000
export const START_CARD = "Tabs asks you before each Cursor command and edit through a hook, but cannot prove from Cursor's SDK that every path goes through it, so a command or edit could still run without asking. Allow this Cursor session?"
export const HINT = "You may start read-only helper sub-agents (the `task` tool) to look things up; they must not change files or run commands that change anything. Tabs asks the owner before each shell command and each file edit through a hook, so every shell call is a separate approval card: combine related checks into ONE shell command. Cursor's own sandbox is requested, but Tabs cannot confirm it is on. Say in one line what you are about to do before you do it."
const CAP = 20_000

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})
/** realpath, resolving only the part that exists (a file about to be created still lives under its real parent). */
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { const d = path.dirname(p); return d === p ? p : path.join(real(d), path.basename(p)) } }
const inside = (cwd: string, p: string): boolean => { const c = real(path.resolve(cwd)), r = real(path.resolve(cwd, p)); return r === c || r.startsWith(c + path.sep) }
const clip = (s: string): string => (s.length > CAP ? `${s.slice(0, CAP)}\n[cut]` : s)

/** A turn failure in plain words; an auth failure also says how to sign in. */
export function failure(e: { message?: string; code?: string; name?: string; status?: number } | null | undefined): string {
  const msg = e?.message || 'Cursor failed'
  const code = e?.code ?? ''
  if (e?.name === 'AuthenticationError' || e?.status === 401 || /unauthenticated|unauthorized/i.test(code)) return `${msg}. ${SIGNED_OUT}`
  if (e?.name === 'RateLimitError' || e?.status === 429 || /^(resource_exhausted|rate_limited|\w*_usage_limit)/i.test(code)) return `Cursor usage limit reached: ${msg}`
  return msg
}

/** What the runner and the cards read for one Cursor tool call: the Claude-named tool and an input shaped for it. Unknown tools and odd args fall through, never throw. */
export function toolUse(cwd: string, name: string, args: unknown): { name: string; input: Record<string, unknown> } {
  const a = obj(args)
  const file = (p: unknown): string => (str(p) ? path.resolve(cwd, str(p)) : '')
  switch (name) {
    case 'shell': {
      const wd = str(a.workingDirectory)
      const command = str(a.command)
      return { name: 'Bash', input: { command: wd && path.resolve(cwd, wd) !== path.resolve(cwd) ? `cd ${path.resolve(cwd, wd)} && ${command}` : command } }
    }
    case 'write': return { name: 'Write', input: { file_path: file(a.path), content: str(a.fileText) } }
    case 'edit': return { name: 'Edit', input: { file_path: file(a.path), old_string: '', new_string: '' } }
    case 'delete': return { name: 'Bash', input: { command: `rm ${file(a.path)}` } }
    case 'read': return { name: 'Read', input: { file_path: file(a.path) } }
    case 'ls': return { name: 'LS', input: { path: file(a.path || a.targetDirectory) || cwd } }
    case 'grep': return { name: 'Grep', input: { pattern: str(a.pattern), path: file(a.path) || cwd } }
    case 'glob': return { name: 'Glob', input: { pattern: str(a.globPattern), path: file(a.targetDirectory) || cwd } }
    case 'task': return { name: 'Agent', input: { description: str(a.description) || 'Helper', prompt: str(a.prompt).slice(0, 4000), ...(str(a.model) ? { model: str(a.model) } : {}) } } // a read-only helper: shown as a sub-agent card
    case 'webSearch': return { name: 'WebSearch', input: { query: str(a.query || a.searchTerm) } }
    case 'webFetch': return { name: 'WebFetch', input: { url: str(a.url) } }
    default: return { name: name ? `cursor_${name.replace(/[^\w-]/g, '_').slice(0, 40)}` : 'cursor_tool', input: a }
  }
}

/**
 * Backup to the hook gate, run on every tool_call event (running and completed, with whatever args it carries): the full Claude Code danger check (force push, hard reset, delete outside the folder)
 * and a file edit outside the session folder. The event arrives once the tool is under way, so this detects and kills; it cannot prevent. The caller words the failure as "may already have run".
 */
export function tripwire(cwd: string, t: { name: string; input: Record<string, unknown> }): string | undefined {
  // Paths are compared as the filesystem sees them (/tmp is /private/tmp on a Mac), so an alias neither hides a delete outside the folder nor flags one inside it.
  const command = str(t.input.command).replace(/(^|[\s'"=(])(\/[^\s'";&|<>()]*)/g, (_m, pre: string, p: string) => pre + real(p))
  const hit = dangerHit(t.name, { ...t.input, ...(command ? { command } : {}) }, ['force-push', 'delete-outside'], { cwd: real(cwd) })
  if (hit === 'force-push') return 'a force push or hard reset'
  if (hit === 'delete-outside') return 'a delete outside the session folder'
  const p = str(t.input.file_path)
  if ((t.name === 'Write' || t.name === 'Edit') && p && !inside(cwd, p)) return `an edit outside the session folder (${p})`
}

/** A tool_result body from a finished Cursor tool call (shell: stdout and stderr; others: the SDK's own result, as text). */
function resultText(r: unknown): { text: string; error: boolean } {
  const x = obj(r)
  const err = x.status === 'error' || x.status === 'failure' || typeof x.error === 'string'
  const v = obj(x.value ?? x.success ?? x)
  if (Array.isArray(v.conversationSteps)) { // a helper sub-agent: what it said, not the raw steps
    const said = v.conversationSteps.map((st: unknown) => str(obj(obj(st).assistantMessage).text)).filter(Boolean).join('\n')
    return { text: clip(said), error: err }
  }
  if (typeof v.stdout === 'string' || typeof v.stderr === 'string') return { text: clip(`${str(v.stdout)}${str(v.stderr)}`), error: err || (typeof v.exitCode === 'number' && v.exitCode !== 0) }
  const t = typeof r === 'string' ? r : JSON.stringify(x.value ?? x.error ?? r ?? '')
  return { text: clip(t ?? ''), error: err }
}

type Img = { data: string; mimeType: string }
/** Words (and pictures) waiting for a turn; `sent` tells the runner they were taken (the queued bubble clears). */
interface Held { text: string; images: Img[]; sent: () => void }

/** Test seam: where the SDK is looked up and how the worker starts. */
export const deps = { resolve: resolveSdk, start: startWorker, canaryMs: CANARY_WAIT_MS, blocked: () => cursorBlocked(sandboxHelper()) }

/** Tools whose tool_call events change something: the hook must have allowed each one (see `granted`). */
const MUTATING = new Set(['Bash', 'Write', 'Edit'])

/**
 * The Cursor engine as an SDK-shaped query: one worker process per session runs `@cursor/sdk` (local agent, restricted tool list, repo settings unloaded). Every shell command and file write reaches
 * `options.canUseTool` (the gate) through a preToolUse/beforeShellExecution hook that talks to a private socket here; a hook that cannot reach us denies. enforcesAsk stays false because the SDK's
 * types and code cannot prove every path goes through a hook, so this also keeps a canary (a mutating tool_call the gate never saw kills the worker) and the tripwire.
 */
export function cursorQuery(ctx: Ctx, rec: Rec, { prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query {
  const out = new Chan<SDKMessage>()
  const cwd = options.cwd ?? rec.cwd
  const seen = new Set<string>()
  const queue: Held[] = []
  const asks = new Set<AbortController>()
  const decided = new Map<string, string>() // hook tool_use_id -> the calls the owner allowed, so a tool that asks twice (preToolUse and beforeShellExecution) shows one card
  const granted: { id: string; sigs: string[] }[] = [] // calls the gate ALLOWED, each claimed by at most one tool event: the canary compares events against these (a denied or forged ask adds nothing)
  const waiting = new Map<string, { t: { name: string; input: Record<string, unknown> }; timer: ReturnType<typeof setTimeout> }>() // tool events seen before their ask
  let baseline = ''
  let homeDir = ''
  let watch: ReturnType<typeof setInterval> | undefined
  let worker: Worker | undefined
  let hooks: HookServer | undefined
  let tid = ''
  let closed = false
  let busy = false
  let turnAt = Date.now()
  let lastText = ''
  let pending = '' // assistant text of this run so far: flushed whole on a tool call or the result, never as fragments
  let opened: ((v: void) => void) | undefined
  let rewound: ((v: void) => void) | undefined
  let thisRun = ''
  const steers = new Map<string, Held>() // words folded into the running turn, waiting for the SDK's answer

  const msg = (m: Record<string, unknown>): void => out.push({ uuid: randomUUID(), session_id: tid, ...m } as unknown as SDKMessage)
  const assistant = (block: Record<string, unknown>): void => msg({ type: 'assistant', parent_tool_use_id: null, message: { id: randomUUID(), type: 'message', role: 'assistant', model: rec.model ?? 'cursor', content: [block], stop_reason: null, usage: {} } })
  const toolResult = (id: string, content: string, isError: boolean): void => msg({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } })
  const flush = (): void => { if (pending.trim()) { lastText = pending; assistant({ type: 'text', text: pending }) } pending = '' }
  const result = (o: { subtype: string; error?: string; empty?: boolean }): void => {
    flush()
    msg({ type: 'result', subtype: o.subtype, is_error: false, ...(o.error ? { errors: [o.error] } : {}), result: lastText, num_turns: o.empty ? 0 : 1, total_cost_usd: 0, duration_ms: Date.now() - turnAt, modelUsage: {}, usage: {} }) // Cursor reports tokens here, not dollars
    lastText = ''
  }
  /** Everything that holds a process, a socket or a decision. */
  const teardown = (): void => { for (const c of asks) c.abort(); clearInterval(watch); for (const w of waiting.values()) clearTimeout(w.timer); waiting.clear(); worker?.kill(); hooks?.close(); opened?.() }
  // fatal: a deliberate stop (gate integrity, sign-in, unreadable output); the runner must not restart it. Only `crash` (the process died) may be restarted.
  const fail = (e: unknown, crash = false): void => { if (closed) return; closed = true; out.fail(Object.assign(e instanceof Error ? e : new Error(errMsg(e)), crash ? {} : { fatal: true })); teardown() } // the runner does not close a query that threw: its worker must not outlive it
  const send = (text: string, images: Img[] = [], sent: () => void = () => undefined): void => { if (tampered()) return; busy = true; turnAt = Date.now(); worker!.write({ op: 'send', text, ...(images.length ? { images } : {}) }); sent() }
  /** The backup stops the session at once: kill the worker's process group now (no polite cancel), and end the session with what may already have happened. */
  function trip(why: string): void {
    if (closed) return
    const m = `Stopped: Cursor started ${why}. Tabs killed it as soon as it noticed, but the command or edit may already have run. Check the folder and git status.`
    options.stderr?.(`${m}\n`)
    fail(new Error(m))
  }

  /** One gate decision; a throw or an abort is a denial. */
  async function gate(g: GateCall, id: string, signal: AbortSignal): Promise<boolean> {
    const ctl = new AbortController()
    asks.add(ctl)
    signal.addEventListener('abort', () => ctl.abort())
    try { return ((await options.canUseTool!(g.toolName, g.input, { signal: ctl.signal, toolUseID: id, suggestions: [] } as never)) as { behavior: string }).behavior === 'allow' } catch { return false } finally { asks.delete(ctl) }
  }
  /** Our hook config, the shell startup files and any other SDK-loaded config in the session's HOME must still be exactly what we wrote: anything else may have switched the gate off. */
  function tampered(): boolean {
    if (!baseline || closed || homeFingerprint(homeDir) === baseline) return false
    trip('a change to the hook settings that gate its commands')
    return true
  }
  const sigsOf = (t: { name: string; input: Record<string, unknown> }): string[] => [`${t.name}:${str(t.input.command) || str(t.input.file_path)}`]
  /** Take the allowed ask that matches this tool event (by the hook's tool_use_id; asks without an id match by command or path). Each is used once. */
  function claim(id: string, t: { name: string; input: Record<string, unknown> }): boolean {
    const sig = sigsOf(t)[0]!
    const i = granted.findIndex((g) => (g.id ? g.id === id : g.sigs.includes(sig)))
    if (i < 0) return false
    granted.splice(i, 1)
    return true
  }
  /** A hook request from the worker's Cursor: gate every call it makes; all must be allowed. */
  async function decide(payload: unknown, signal: AbortSignal): Promise<{ allow: true } | { allow: false; message: string }> {
    if (closed) return { allow: false, message: 'The session has ended' }
    if (tampered()) return { allow: false, message: 'Tabs stopped this session.' }
    const { id, calls, deny } = hookCalls(cwd, payload)
    if (deny) return { allow: false, message: deny }
    const key = JSON.stringify(calls)
    if (id && decided.get(id) === key) return { allow: true }
    for (const g of calls) if (!(await gate(g, id || randomUUID(), signal))) {
      // A tool announced before its ask and then refused never runs: it is not a canary hit.
      const w = id ? waiting.get(id) : undefined
      if (w) { clearTimeout(w.timer); waiting.delete(id) }
      return { allow: false, message: 'The owner did not allow this in Tabs.' }
    }
    if (closed || tampered()) return { allow: false, message: 'The session has ended' }
    if (id) decided.set(id, key)
    // Only an ALLOWED ask is remembered, so a denied or forged one cannot excuse a later command that runs without a hook.
    if (calls.length) {
      granted.push({ id, sigs: calls.map((g) => `${g.toolName}:${str(g.input.command) || str(g.input.file_path)}`) })
      for (const [wid, w] of [...waiting]) if (claim(wid, w.t)) { clearTimeout(w.timer); waiting.delete(wid) }
    }
    return { allow: true }
  }

  /** One stream message from the SDK; anything that is not the shape we know is skipped, never fatal. */
  function onStream(m: Record<string, any>): void {
    if (m.type === 'thinking' && str(m.text).trim()) { flush(); assistant({ type: 'thinking', thinking: str(m.text) }); return }
    if (m.type === 'task') { if (str(m.text)) options.stderr?.(`${str(m.text)}\n`); return } // a helper's progress goes to the session terminal
    if (m.type === 'assistant') {
      for (const b of Array.isArray(obj(m.message).content) ? obj(m.message).content : []) if (obj(b).type === 'text') pending += str(obj(b).text)
    } else if (m.type === 'tool_call' && str(m.call_id)) {
      const id = str(m.call_id)
      const t = toolUse(cwd, str(m.name), m.args)
      if (tampered()) return
      // Every event, running or completed, with its own args: the first one may carry partial args.
      const why = tripwire(cwd, t)
      if (why) return trip(why)
      if (!seen.has(id)) {
        seen.add(id)
        flush()
        // The canary: a command or edit with no allowed ask means the gate is not in the path. The SDK may announce a tool just before its hook runs, so wait briefly for the ask; none by then kills the worker.
        if (MUTATING.has(t.name) && !claim(id, t)) waiting.set(id, { t, timer: setTimeout(() => { waiting.delete(id); trip('a command or edit that Tabs\'s approval hook never allowed (the gate is not active)') }, deps.canaryMs) })
        assistant({ type: 'tool_use', id, ...t })
      }
      if (m.status === 'completed' || m.status === 'error') {
        const r = resultText(m.result)
        if (r.text) options.stderr?.(`${r.text}${r.text.endsWith('\n') ? '' : '\n'}`) // a command's output goes to the session terminal
        toolResult(id, r.text, r.error || m.status === 'error')
      }
    }
  }

  function onEvent(m: Record<string, any>): void {
    switch (m.ev) {
      case 'started': if (str(m.runId)) thisRun = str(m.runId); break
      case 'steered': {
        const held = steers.get(str(m.id))
        steers.delete(str(m.id))
        if (!held) break
        if (m.outcome === 'complete_delivered' || m.outcome === 'queued') held.sent() // the run has the words
        else if (busy) queue.push(held) // not folded in: it starts the next turn
        else send(held.text, held.images, held.sent)
        break
      }
      case 'rewound': if (typeof m.error === 'string') options.stderr?.(`Cursor: the conversation was not rewound: ${m.error}\n`); rewound?.(); rewound = undefined; break
      case 'ready': tid = str(m.agentId); opened?.(); opened = undefined; break
      case 'msg': onStream(obj(m.m)); break
      case 'log': if (str(m.text)) options.stderr?.(str(m.text)); break
      case 'result': {
        busy = false
        if (m.status !== 'cancelled' && str(m.runId)) { rec.cursorRuns = [...(rec.cursorRuns ?? []), str(m.runId)] } // a rewind point remembers this count: going back to it keeps this run's checkpoint
        const u = obj(m.usage)
        const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
        if (typeof u.inputTokens === 'number' || typeof u.outputTokens === 'number') rec.tokens = { input: Math.max(0, n(u.inputTokens) - n(u.cacheReadTokens)), output: n(u.outputTokens) + n(u.reasoningTokens), cacheRead: n(u.cacheReadTokens), cacheWrite: n(u.cacheWriteTokens) } // tokens only: no ctx.usage.record, the billing source is the owner's own Cursor sign-in
        if (m.status === 'cancelled') result({ subtype: 'error_during_execution', empty: true }) // the owner's own interrupt: the runner reads it as one
        else if (m.status === 'error') result({ subtype: 'error_during_execution', error: failure(obj(m.error)) })
        else result({ subtype: 'success' })
        const next = queue.shift()
        if (next !== undefined && !closed) send(next.text, next.images, next.sent)
        break
      }
      case 'error': {
        if (m.code === 'signed_out') return fail(new Error(SIGNED_OUT))
        if (m.code === 'not_installed') return fail(new Error(NOT_INSTALLED))
        if (m.name === 'AgentNotFoundError') return fail(new Error('That Cursor session no longer exists in Cursor. Start a new session.'))
        fail(new Error(failure(m)))
      }
    }
  }

  async function boot(): Promise<void> {
    if (!deps.resolve()) throw new Error(NOT_INSTALLED)
    // Cursor runs on the owner's own sign-in (a subscription): attended chats only, before anything starts.
    if (rec.source !== 'user') throw new NeedsUnattendedModel(ATTENDED_ONLY)
    // A session that read untrusted content must always ask before a command; the hook gate is unproven, so it does not run here.
    if (rec.tainted) throw new ConfigError(TAINTED)
    // enforcesAsk is false, so every mode raises one card first: an mcp__ name is not auto-approved by the policy, and the override class below keeps a Bot's Skip permissions from waiving it.
    // `_sensitive: 'override'` is a Skip-permissions floor class: even a Bot on Skip gets this card.
    if (!(await gate({ toolName: 'mcp__cursor__start_session', input: { message: START_CARD, _sensitive: 'override' } }, `cursor-start:${rec.id}:${randomUUID()}`, new AbortController().signal))) throw new ConfigError('The Cursor session was not allowed to start.')
    if (closed) return
    const shut = options.permissionMode !== 'bypassPermissions' ? await deps.blocked() : undefined
    if (shut) throw new ConfigError(shut)
    hooks = await startHookServer(decide)
    const node = resolveNode()
    if (!node) throw new Error(NOT_INSTALLED)
    const prepared = prepareHome({ dir: path.join(ctx.cfg.dataRoot, 'cursor', 'sessions', rec.id), realHome: realHome(), node, hook: HOOK, sock: hooks.sock, token: hooks.token, ino: hooks.ino })
    const home = prepared.home
    baseline = prepared.fingerprint
    homeDir = home
    rec.privateHome = home // the policy resolves ~ and $HOME to it, and treats it as owner data
    watch = setInterval(() => void tampered(), 300)
    watch.unref()
    if (closed) return teardown()
    worker = deps.start('session', cwd, options.env ?? process.env, { onStderr: options.stderr, sessionId: rec.id, home, onOverflow: () => fail(new Error('Cursor sent an oversized message and was stopped.')) })
    rec.pid = worker.pid
    void worker.exited.then((code) => fail(new Error(`Cursor stopped unexpectedly (status ${code})`), true))
    worker.onLine((l) => { const m = parseLine(l); if (m) onEvent(m) }) // a line that is not an event is ignored
    const ready = new Promise<void>((r) => { opened = r })
    const bot = ctx.agents.get(rec.agentId)
    // The Bot's coding model counts only when its coding engine is Cursor SDK: another engine's ids are not Cursor's.
    const want = options.model ?? ((bot?.codingEngine === 'cursor' && bot.codingModel) || bot?.model)
    // A rewind (rewind.ts) names the run the conversation goes back to; the worker moves the agent's checkpoint head there before it is opened.
    if (options.resume && rec.cursorKeep) {
      const keep = rec.cursorKeep
      delete rec.cursorKeep
      const done = new Promise<void>((r) => { rewound = r })
      worker.write({ op: 'rewind', agentId: options.resume, cwd, runId: keep })
      await Promise.race([done, new Promise<void>((r) => setTimeout(r, 30_000))])
    }
    const sandbox = options.permissionMode !== 'bypassPermissions' // every mode but Skip permissions asks for the SDK's own sandbox
    worker.write({ op: 'open', cwd, plan: options.permissionMode === 'plan' || rec.ccMode === 'plan', sandbox, ...(options.resume ? { resume: options.resume } : {}), ...(want ? { model: String(want).replace(/^cursor:/, '') } : {}) })
    await ready
    if (closed) return
    msg({ type: 'system', subtype: 'init', model: rec.model ?? 'cursor', cwd, tools: [], mcp_servers: [], apiKeySource: 'none', permissionMode: 'default' })
    for await (const m of prompt) {
      if (closed) return
      const { text, images } = toCursorMessage(m.message.content)
      // A uuid marks a message the runner tracks as queued: echo it once the SDK has it, so the bubble clears.
      const u = (m as { uuid?: string }).uuid
      const sent = (): void => { if (u) msg({ type: 'user', isReplay: true, uuid: u, parent_tool_use_id: null, message: { role: 'user', content: text } }) }
      const held: Held = { text, images, sent }
      const pri = (m as { priority?: string }).priority
      if (busy && pri === 'now') { // a steer that cuts the turn: its words start the next one
        const cut = thisRun
        await interrupt()
        for (let n = 0; busy && thisRun === cut && n < 50; n++) await new Promise((r) => setTimeout(r, 100))
        if (busy) queue.push(held); else send(text, images, sent)
      } else if (busy && !images.length) { // plain Enter mid-turn: fold the words into the run (SDK Run.steer); declined, they wait for the next turn
        const id = randomUUID()
        steers.set(id, held)
        worker!.write({ op: 'steer', id, text })
      } else if (busy) queue.push(held) // a picture cannot be folded in
      else send(text, images, sent)
    }
  }

  function interrupt(): Promise<void> {
    for (const c of asks) c.abort()
    if (busy) worker?.write({ op: 'cancel' })
    return Promise.resolve()
  }
  function close(): void {
    if (closed) return
    closed = true
    teardown()
    out.close()
  }

  options.abortController?.signal.addEventListener('abort', close)
  void boot().catch((e) => fail(e))
  return { next: () => out.next(), return: async () => (close(), { value: undefined, done: true as const }), throw: async (e: unknown) => (close(), Promise.reject(e)), [Symbol.asyncIterator]() { return this }, interrupt, close } as unknown as Query
}
