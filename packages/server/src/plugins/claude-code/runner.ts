import { redactSecrets } from '../../redact.js'
import { postInstead, wakeFailed, wakeRuns } from '../../errors.js'
import { log } from '../../log.js';
import fs from 'node:fs'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { commitsSince, commitsSinceAsync, killPid, pidAlive } from '../../jobs.js'
import { ntfyNotifier } from '../notify/push.js'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { forkSession as sdkFork, query as sdkQuery, type AgentInfo, type ModelInfo, type ModelUsage, type Options, type Query, type SDKMessage, type SDKUserMessage, type SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { CODE_PERMISSION_MODES, scrubSecrets, stepPhrase, type CodeCaps, type CodeConfig, type CodeControl, type CodeEffort, type CodeNeedsConfirm, type CodePermissionMode, type Initiator } from '@boathouse/protocol'
import { FALLBACK_PRICE, priceOf } from '../../providers/models.js'
import type { Ctx } from '../../ctx.js'
import { resolveKey } from '../../providers/keys.js'
import { HttpError, errMsg, tailOf, uid } from '../../util.js'
import { resolveClaudeCli } from './cli.js'
import { fakeQuery } from './fakeprovider.js'
import { addWorktree, worktrees } from './git.js'
import { mem } from './memory.js'
import { CODING_FREE_PCT, hasCodingSkill } from '../coding/gate.js'
import { canUseToolFor } from './perms.js'
import type { CodeWaiting } from '@boathouse/protocol'
import { denyPendingHalted, restoreWaiting } from './prompts.js'
import { dropHookSecret, newHookSecret } from './policy.js'
import { addEvent, config, env as clock, events, MAX_SESSIONS, originOf, repoOf, sessions, syncCard, type Rec } from './store.js'
import { judge, env as watchEnv } from './watch.js'
import { CARD_HINT, claudeArgs } from './interactive.js'
import { childEnv, codeEventText, spawnPtyAny, termAppend, termRegister, termSource, type PtyProc } from './term.js'
import { CtxWeakMap } from '../../rawctx.js'

/** Test seam: the SDK (a stub under BOATHOUSE_FAKE_PROVIDER, like the model providers). */
// Test runs (node --test) and the fake provider never open a real `claude` TUI; a test that wants the pty stubs spawnPty.
/** The last message kept per session, for claude_code_status (the UI gets 2 KB of it). */
const LAST = 16_384
const noPty = process.env.NODE_TEST_CONTEXT !== undefined || process.env.BOATHOUSE_FAKE_PROVIDER === '1'
/** `report` reads the git facts off the event path, then posts. */
export const env = { spawnPty: (noPty ? () => null : spawnPtyAny) as (cmd: string, args: string[], cwd: string) => PtyProc | null, query: (process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? fakeQuery : sdkQuery) as typeof sdkQuery, report: (ctx: Ctx, s: Rec, what: string): void => { if (/^is waiting/.test(what)) return report(ctx, s, what); void evidenceOfAsync(s).then((ev) => report(ctx, s, what, ev)) }, resolveCli: (override?: string): string | undefined => (process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? undefined : resolveClaudeCli(override)),
  /** Is this pid a `claude` process (guards pid reuse after a restart)? */
  isClaude: (pid: number): boolean => { try { return /claude/.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 })) } catch { return false } },
  kill: (pid: number): void => killPid(pid),
  /** SDK forkSession: copies the transcript (optionally up to one message) into a new resumable session. */
  fork: (id: string, o: { dir: string; upToMessageId?: string }): Promise<{ sessionId: string }> => sdkFork(id, o) }

/** E19: Stop all also covers Claude Code. Start, resume and steer refuse while halted; stop, status and logs stay open. */
export const HALTED = 'Boathouse is stopped. Resume in Settings.'
const assertRunning = (ctx: Ctx): void => { if (ctx.settings.get().halted) throw new HttpError(409, HALTED) }

export const CLI_MISSING = 'Claude Code CLI not found. Install it with `curl -fsSL https://claude.ai/install.sh | bash` (or `npm i -g @anthropic-ai/claude-code`), then run `claude` once to sign in, or set the CLI path in Settings → Claude Code.'
/** The SDK\'s "native binary not found" error becomes an actionable repair message. */
export const cliError = (e: unknown): string => (/Native CLI binary .* not found/s.test(errMsg(e)) ? CLI_MISSING : errMsg(e))

/** Async iterable that blocks until a message is pushed and ends on close: keeps the SDK process open for steering. */
export class PushQueue<T> implements AsyncIterable<T> {
  private q: T[] = []
  private waiting: ((r: IteratorResult<T>) => void)[] = []
  private closed = false
  push(v: T): boolean {
    if (this.closed) return false
    const w = this.waiting.shift()
    if (w) w({ value: v, done: false })
    else this.q.push(v)
    return true
  }
  close(): void {
    this.closed = true
    for (const w of this.waiting.splice(0)) w({ value: undefined, done: true })
  }
  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => (this.q.length ? Promise.resolve({ value: this.q.shift()!, done: false }) : this.closed ? Promise.resolve({ value: undefined, done: true }) : new Promise((r) => this.waiting.push(r))),
      return: async () => (this.close(), { value: undefined, done: true }),
    }
  }
}

interface Live {
  query: Query
  input: PushQueue<SDKUserMessage>
  abort: AbortController
  /** The one shared record: every mutation goes through it, then `save`. */
  rec: Rec
  resumed: boolean
  done: boolean
  idleAt?: number
  /** Last hook or SDK message (watchdog). */
  activeAt?: number
  /** Interactive: a tool call is in flight since then (Claude Code's own timeout ends hung tools). */
  toolSince?: number
  /** The watchdog found Claude Code blocked on a terminal prompt and told the owner. */
  blocked?: boolean
  interrupted?: boolean
  /** Step text without the " · 12s" progress suffix. */
  base?: string
  /** Last viewport the owner reported. The SDK has no pty, so this is only recorded. */
  cols?: number
  rows?: number
  /** Interactive mode: the real `claude` TUI in a pty. `query` is a stub, so there are no events, no canUseTool gating and no turn-end signal (see spawnInteractive). */
  pty?: PtyProc
  /** Interactive mode: clears the hooks tail and the startup timer. */
  unwatch?: () => void
  /** Assistant text streaming in (stream_event deltas), shown until the finished message lands. */
  partial?: string
  /** Context tokens of the last main-thread assistant message (input + cache), for context % without getContextUsage. */
  ctxTokens?: number
}
const livesByCtx = new CtxWeakMap<Map<string, Live>>()
/** The live session's shared record, if it is running. */
export const liveRec = (ctx: Ctx, id: string): Rec | undefined => livesByCtx.get(ctx)?.get(id)?.rec
/** Last owner-reported viewport for a live session. */
export const termSize = (ctx: Ctx, id: string): { cols?: number; rows?: number } | undefined => {
  const l = livesByCtx.get(ctx)?.get(id)
  return l ? { cols: l.cols, rows: l.rows } : undefined
}
/** Streaming text of a live session, merged into the session read (never stored). */
export const livePartial = (ctx: Ctx, id: string): string | undefined => livesByCtx.get(ctx)?.get(id)?.partial || undefined
const livesOf = (ctx: Ctx): Map<string, Live> => livesByCtx.get(ctx) ?? (livesByCtx.set(ctx, new Map()), livesByCtx.get(ctx)!)
/** Cumulative modelUsage already recorded, per session. */
const seen = new Map<string, Record<string, ModelUsage>>()
const lastSync = new Map<string, number>()
const syncTimers = new Map<string, NodeJS.Timeout>()
const SYNC_MS = 500

/** A new turn begins: fresh turn id, remember the brief, and fold in notes queued while idle. */
function beginTurn(s: Rec, text: string): string {
  s.turnId = uid().slice(0, 6)
  s.turnAt = clock.now()
  s.lastBrief = text
  const n = s.pendingNotes
  delete s.pendingNotes
  return n?.length ? `[Notes queued while you were idle]\n${n.map((x) => `- ${x}`).join('\n')}\n\n${text}` : text
}
const stale = (s: Rec, expected?: string): void => {
  if (expected && expected !== s.turnId) throw new HttpError(409, `Stale turn: expected ${expected} but the session is on turn ${s.turnId ?? '(none)'}; check claude_code_status and retry`)
}

/** Each owner message gets a uuid: the owner note keeps it, so rewind and branch can target that message. */
const userMsg = (text: string, priority?: 'now' | 'next', blocks: object[] = []): SDKUserMessage => ({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: blocks.length ? ([{ type: 'text', text }, ...blocks] as never) : text }, parent_tool_use_id: null, ...(priority ? { priority } : {}) })

/** Persist, and sync the chat card: at most one update per 500 ms per session unless `force` (a trailing flush follows a skipped one). */
export function save(ctx: Ctx, s: Rec, force = false): void {
  sessions(ctx).put(s)
  const now = clock.now()
  if (force || now - (lastSync.get(s.id) ?? -Infinity) >= SYNC_MS) {
    lastSync.set(s.id, now)
    clearTimeout(syncTimers.get(s.id))
    syncTimers.delete(s.id)
    syncCard(ctx, s)
    return
  }
  if (syncTimers.has(s.id)) return
  syncTimers.set(s.id, setTimeout(() => {
    syncTimers.delete(s.id)
    try {
      const f = liveRec(ctx, s.id) ?? sessions(ctx).get(s.id)
      if (f) (lastSync.set(s.id, clock.now()), syncCard(ctx, f))
    } catch { /* ctx closed */ }
  }, SYNC_MS).unref())
}
export const note = (ctx: Ctx, s: Rec, text: string, uuid?: string): void => void addEvent(ctx, s.id, { kind: 'note', text, ...(uuid ? { uuid } : {}) })
/** Pending approval/question asks per session (prompts.ts keeps it): while any is open the session is `waiting`, whoever asks for `running`. */
export const pendingAsks = new WeakMap<Rec, CodeWaiting[]>()
/** Change state (status event on a real change) and flush the card. */
/** Hook-driven sessions never pump SDK messages, so the job's log only grows when we say so. waiting/idle = alive, not stalled. */
function beat(ctx: Ctx, s: Rec): void {
  const idle = s.state === 'waiting' || s.state === 'idle'
  const waiting = s.state === 'waiting'
  const line = s.step ?? (s.state === 'waiting' ? 'Waiting for your approval' : s.state === 'idle' ? 'Turn finished' : 'working')
  try { ctx.tasks.touchHandle(`claude-code:${s.id}`, line, { idle, waiting }) } catch { /* not registered */ }
}
export function setState(ctx: Ctx, s: Rec, state: Rec['state']): void {
  if (state === 'running' && pendingAsks.get(s)?.length) state = 'waiting'
  if (s.state !== state) {
    s.state = state
    addEvent(ctx, s.id, { kind: 'status', state })
    beat(ctx, s)
    if (state === 'stopped' || state === 'failed') for (const id of s.decidedCards?.splice(0) ?? []) ctx.tx.update(id, { state: 'done', note: 'Session ended' })
  }
  save(ctx, s, true)
}

// ---- options ----
/** Anti-goals, enforced in code: the runner never auto-approves anything. */
export function assertSafe(o: Options): void {
  if (o.permissionMode === 'bypassPermissions') throw new Error('bypassPermissions is not allowed')
  if ('allowDangerouslySkipPermissions' in o) throw new Error('allowDangerouslySkipPermissions is not allowed')
  if ('allowedTools' in o) throw new Error('allowedTools is not allowed (it skips canUseTool)')
}
/** The SDK's env replaces process.env: strip the Anthropic key variables and anything credential-named, then set the key only under auth 'apiKey'. */
/** `env -i` drops the TERM tmux sets, and the app has no locale when launched from Finder: without these the TUI renders plain, colorless and without box drawing. */
export function ttyEnv(e: Record<string, string | undefined>): Record<string, string | undefined> {
  const utf8 = (v?: string) => (v && /utf-?8/i.test(v) ? v : undefined)
  const lang = utf8(e.LC_ALL) ?? utf8(e.LANG) ?? 'en_US.UTF-8'
  return { ...e, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: lang, LC_ALL: lang, LC_CTYPE: lang }
}

export function buildEnv(ctx: Ctx, auth: CodeConfig['auth']): Record<string, string | undefined> {
  const e = childEnv() // the session's shell must not inherit Boathouse's credentials
  if (auth === 'apiKey') {
    const k = resolveKey(ctx, 'anthropic')
    if (!k) throw new Error('Add an Anthropic key (Settings), or switch Claude Code to its own login')
    e.ANTHROPIC_API_KEY = k.key
  }
  return e
}

// ---- labels ----
const EDIT = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const pathOf = (i: Record<string, unknown>): string | undefined => (typeof i.file_path === 'string' ? i.file_path : typeof i.notebook_path === 'string' ? i.notebook_path : undefined)
const relTo = (cwd: string, p: string): string => {
  const r = path.isAbsolute(p) ? path.relative(cwd, p) : p
  return r.startsWith('..') ? p : r || p
}
export function stepOf(cwd: string, name: string, i: Record<string, unknown>): string {
  const p = pathOf(i)
  if (name === 'Bash') return `Running ${scrubSecrets(String(i.command ?? '')).slice(0, 60)}`
  if (EDIT.has(name)) return p ? `Editing ${relTo(cwd, p)}` : 'Editing'
  if (name === 'Read') return p ? `Reading ${relTo(cwd, p)}` : 'Reading'
  if (name === 'Grep' || name === 'Glob') return 'Searching'
  if (name === 'Agent' || name === 'Task') return 'Delegating'
  return stepPhrase(name)?.doing ?? 'Working' // a raw tool id never reaches the owner's status line
}
const addFile = (s: Rec, p: string): void => {
  const r = relTo(s.cwd, p)
  if (!s.files.includes(r) && s.files.length < 200) s.files.push(r)
}
/** Edits and todo lists keep 20 KB so the UI can draw the diff or checklist; other inputs 2 KB. */
const RICH = new Set([...EDIT, 'TodoWrite'])
const capInput = (i: unknown, name = ''): unknown => {
  const j = JSON.stringify(i) ?? ''
  const cap = RICH.has(name) ? 20_000 : 2048
  return j.length <= cap ? i : `${j.slice(0, cap)}...`
}
const textOf = (c: unknown): string => {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  const imgs = c.filter((x) => (x as { type?: string } | null)?.type === 'image').length
  return c.map((x) => (x && typeof x === 'object' && (x as { type?: string }).type === 'text' ? String((x as { text?: unknown }).text ?? '') : '')).join('') + (imgs ? `\n[${imgs} image${imgs > 1 ? 's' : ''} returned]` : '')
}
/** Hook tool_response: a string, or an object whose useful text sits in stdout/content/output/error. */
const responseText = (r: unknown): string => (typeof r === 'string' ? r : !r || typeof r !== 'object' ? '' : (['stdout', 'content', 'output', 'error'].map((k) => (r as Record<string, unknown>)[k]).find((v) => typeof v === 'string' && v) as string | undefined) ?? (JSON.stringify(r) ?? ''))

// ---- message loop ----
type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean }
type Loose = Record<string, unknown> & { type: string; subtype?: string }
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
/** Handled without a note: derived elsewhere (state, progress) or too chatty to show. */
const QUIET = new Set(['session_state_changed', 'thinking_tokens', 'control_request_progress', 'hook_started', 'hook_progress', 'task_progress', 'worker_shutting_down', 'files_persisted', 'tool_use_summary', 'memory_recall'])

const capsFrom = (o: { models?: ModelInfo[]; commands?: SlashCommand[]; agents?: AgentInfo[] }): Partial<CodeCaps> => ({
  ...(o.models ? { models: o.models.map((m) => ({ value: m.value, label: m.displayName || m.value, ...(m.description ? { description: m.description } : {}), ...(m.supportedEffortLevels?.length ? { efforts: [...m.supportedEffortLevels] } : {}) })) } : {}),
  ...(o.commands ? { commands: o.commands.map((c) => ({ name: c.name, ...(c.description ? { description: c.description } : {}), ...(c.argumentHint ? { hint: c.argumentHint } : {}) })) } : {}),
  ...(o.agents ? { agents: o.agents.map((a) => ({ name: a.name, ...(a.description ? { description: a.description } : {}) })) } : {}),
})
const mcpOf = (v: unknown): CodeCaps['mcp'] => (Array.isArray(v) ? v.map((y: { name?: unknown; status?: unknown } | null) => ({ name: String(y?.name ?? '?'), status: String(y?.status ?? 'unknown') })) : [])
/** system/init: names only (descriptions come from supportedCommands and friends). */
const initCaps = (x: Loose): Partial<CodeCaps> => ({
  commands: strs(x.slash_commands).map((name) => ({ name })), tools: strs(x.tools), mcp: mcpOf(x.mcp_servers),
  ...(strs(x.agents).length ? { agents: strs(x.agents).map((name) => ({ name })) } : {}), ...(typeof x.output_style === 'string' ? { outputStyle: x.output_style } : {}),
})

/** Ask the live SDK session what it offers. The live terminal has no control channel: `probe` asks a short-lived idle query instead. */
async function discover(ctx: Ctx, l: Live): Promise<void> {
  const q = l.query as Partial<Query>
  if (l.pty || !q.supportedModels || !q.supportedCommands) return
  try {
    const [models, commands, agents, mcp] = await Promise.all([q.supportedModels(), q.supportedCommands(), q.supportedAgents?.() ?? Promise.resolve(undefined), q.mcpServerStatus?.() ?? Promise.resolve(undefined)])
    l.rec.caps = { ...l.rec.caps, ...capsFrom({ models, commands, agents }), ...(mcp ? { mcp: mcpOf(mcp) } : {}), at: clock.now() }
    save(ctx, l.rec)
  } catch { /* the session closed first */ }
}
const probes = new Map<string, { at: number; p: Promise<CodeCaps> }>()
export const PROBE_MS = 10 * 60_000
/** Claude Code's own model, command, agent and MCP lists for a folder, from an idle query's initialize answer (no model call). Cached 10 min per folder. */
export function probe(ctx: Ctx, cwd: string): Promise<CodeCaps> {
  const hit = probes.get(cwd)
  if (hit && clock.now() - hit.at < PROBE_MS) return hit.p
  const c = config(ctx)
  const input = new PushQueue<SDKUserMessage>()
  const abort = new AbortController()
  const run = (async (): Promise<CodeCaps> => {
    const cli = env.resolveCli(c.cliPath)
    const options: Options = { cwd, permissionMode: 'default', canUseTool: async () => ({ behavior: 'deny', message: 'Capability probe' }), abortController: abort, settingSources: ['user', 'project', 'local'], env: buildEnv(ctx, c.auth), ...(cli ? { pathToClaudeCodeExecutable: cli } : {}) }
    assertSafe(options)
    const q = env.query({ prompt: input, options })
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('Claude Code did not answer the capability probe')), 20_000); timer.unref() })
      const [init, mcp] = await Promise.race([Promise.all([q.initializationResult(), q.mcpServerStatus().catch(() => undefined)]), late])
      return { ...capsFrom(init), ...(mcp ? { mcp: mcpOf(mcp) } : {}), ...(init.output_style ? { outputStyle: init.output_style } : {}), at: clock.now() }
    } finally { clearTimeout(timer); input.close(); abort.abort(); try { q.close() } catch { /* gone */ } }
  })()
  probes.set(cwd, { at: clock.now(), p: run })
  run.catch(() => probes.delete(cwd))
  return run
}
/** A session's caps: the live SDK session's answers, else the folder probe (live terminal, ended sessions). */
export async function capsFor(ctx: Ctx, id: string): Promise<CodeCaps> {
  const s = need(ctx, id)
  const l = livesOf(ctx).get(id)
  if (l && !l.pty) { await discover(ctx, l); if (l.rec.caps?.models) return l.rec.caps }
  const p = await probe(ctx, s.cwd)
  return { ...p, ...(s.caps?.tools ? { tools: s.caps.tools } : {}) }
}

function partialOf(l: Live, x: Loose): void {
  const e = (x.event ?? {}) as { type?: string; delta?: { type?: string; text?: string } }
  if (x.parent_tool_use_id) return // subagent text arrives whole
  if (e.type === 'message_start') l.partial = ''
  else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') l.partial = ((l.partial ?? '') + (e.delta.text ?? '')).slice(-20_000)
  else if (e.type === 'content_block_delta' && e.delta?.type === 'thinking_delta') l.rec.step = 'Thinking'
}

/** Background tasks and subagents, from task_* messages or the Task hooks. */
function taskOf(ctx: Ctx, s: Rec, x: Loose): void {
  const id = str(x.task_id)
  if (!id) return
  const list = (s.tasks ??= [])
  let t = list.find((y) => y.id === id)
  if (!t) { t = { id, description: (str(x.description) || str(x.summary) || str(x.task_type) || 'Background task').slice(0, 200), status: 'running' }; list.push(t); if (list.length > 30) list.shift() }
  if (x.subtype === 'task_notification') { t.status = str(x.status) || 'done'; note(ctx, s, `Task ${t.status}: ${t.description}${x.summary && x.summary !== t.description ? ` (${str(x.summary).slice(0, 300)})` : ''}`) }
  else if (x.subtype === 'task_started') note(ctx, s, `Task started: ${t.description}`)
  else if (typeof x.status === 'string') t.status = x.status
}

/** Any message this file does not know yet still shows, as a session note, so new SDK types surface without a code change. */
function unknownMsg(ctx: Ctx, s: Rec, x: Loose): void {
  const { type, subtype, uuid: _u, session_id: _s, ...rest } = x
  note(ctx, s, `Claude Code ${type}${subtype ? `/${subtype}` : ''}: ${(JSON.stringify(rest) ?? '').slice(0, 300)}`)
}

function systemMsg(ctx: Ctx, l: Live, x: Loose): void {
  const s = l.rec
  const sub = x.subtype ?? ''
  const n = (t: string) => note(ctx, s, t)
  if (sub === 'compact_boundary') { const c = (x.compact_metadata ?? {}) as { trigger?: string; pre_tokens?: number; post_tokens?: number }; n(`Conversation compacted (${c.trigger ?? 'auto'}): ${c.pre_tokens ?? '?'} → ${c.post_tokens ?? '?'} tokens`) }
  else if (sub === 'local_command_output') addEvent(ctx, s.id, { kind: 'text', text: str(x.content).slice(0, 20_000) }) // a typed /context, /usage, /cost: its output is the reply
  else if (sub === 'api_retry') { s.step = `Retrying the API (${x.attempt}/${x.max_retries})`; n(`API retry ${x.attempt}/${x.max_retries}${x.error_status ? ` after HTTP ${x.error_status}` : ''}; next try in ${Math.round(Number(x.retry_delay_ms) / 1000)}s`) }
  else if (sub === 'notification') n(`Claude Code: ${str(x.text).slice(0, 1000)}`)
  else if (sub === 'informational') { if (x.level !== 'info') n(str(x.content).slice(0, 2000)) }
  else if (sub === 'task_started' || sub === 'task_updated' || sub === 'task_notification') taskOf(ctx, s, x)
  else if (sub === 'status') {
    if (typeof x.permissionMode === 'string') s.permissionMode = x.permissionMode
    if (x.status === 'compacting') s.step = 'Compacting the conversation'
    if (x.compact_result === 'failed') n(`Compaction failed${x.compact_error ? `: ${str(x.compact_error)}` : ''}`)
  } else if (sub === 'hook_response') { if (x.outcome !== 'success') n(`Hook ${str(x.hook_name)} (${str(x.hook_event)}) ${str(x.outcome)}${x.stderr ? `: ${str(x.stderr).slice(0, 300)}` : ''}`) }
  else if (sub === 'permission_denied') n(`Claude Code denied ${str(x.tool_name)}${x.decision_reason ? ` (${str(x.decision_reason)})` : ''}`)
  else if (sub === 'model_refusal_fallback') n(`The model refused; Claude Code ${x.direction === 'revert' ? 'went back to' : 'retried with'} the fallback model`)
  else if (sub === 'model_refusal_no_fallback') n('The model refused and no fallback model is set')
  else if (sub === 'commands_changed') void discover(ctx, l)
  else if (!QUIET.has(sub)) unknownMsg(ctx, s, x)
  save(ctx, s)
}

function handle(ctx: Ctx, l: Live, m: SDKMessage): void {
  const s = l.rec
  l.activeAt = clock.now()
  const x = m as unknown as Loose
  if (m.type === 'stream_event') return partialOf(l, x) // per token: no save, no job beat
  if (m.type === 'system' && m.subtype === 'init') {
    s.sdkSessionId = m.session_id
    s.model = m.model
    s.caps = { ...s.caps, ...initCaps(x), at: clock.now() }
    if (typeof x.permissionMode === 'string') s.permissionMode = x.permissionMode
    s.startedAt ??= clock.now()
    if (s.state !== 'waiting') setState(ctx, s, 'running')
    else save(ctx, s, true)
    void discover(ctx, l)
  } else if (m.type === 'assistant') {
    delete s.error // the turn is progressing again
    if (s.state === 'idle') (delete l.idleAt, setState(ctx, s, 'running'))
    const parent = m.parent_tool_use_id ?? undefined
    const by = parent ? { parent } : {}
    if (!parent) {
      delete l.partial
      const u = (m.message as unknown as { usage?: Record<string, number> }).usage
      const n = u ? (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) : 0
      if (n > 0) l.ctxTokens = n
    }
    for (const b of m.message.content as unknown as Block[]) {
      if (b.type === 'text' && b.text?.trim()) {
        if (!parent) s.lastText = redactSecrets(b.text.slice(0, LAST))
        addEvent(ctx, s.id, { kind: 'text', text: b.text.slice(0, 20_000), ...by })
      } else if (b.type === 'thinking' && b.thinking?.trim()) {
        addEvent(ctx, s.id, { kind: 'thinking', text: b.thinking.slice(0, 20_000), ...by })
      } else if (b.type === 'tool_use' && b.id && b.name) {
        const input = b.input ?? {}
        addEvent(ctx, s.id, { kind: 'tool_use', id: b.id, name: b.name, input: capInput(input, b.name), ...by })
        l.base = s.step = stepOf(s.cwd, b.name, input)
        const p = EDIT.has(b.name) ? pathOf(input) : undefined
        if (p) addFile(s, p)
      }
    }
    save(ctx, s)
  } else if (m.type === 'user') {
    if ((m as { isReplay?: boolean }).isReplay) return
    const content = m.message.content
    for (const b of (Array.isArray(content) ? content : []) as unknown as Block[]) {
      if (b.type === 'tool_result' && b.tool_use_id) addEvent(ctx, s.id, { kind: 'tool_result', toolUseId: b.tool_use_id, tail: tailOf(textOf(b.content), 2048), isError: !!b.is_error })
    }
    const fp = (m.tool_use_result as { filePath?: unknown } | undefined)?.filePath
    if (typeof fp === 'string') addFile(s, fp)
    save(ctx, s)
  } else if (m.type === 'tool_progress') {
    s.step = `${l.base ?? stepPhrase(m.tool_name)?.doing ?? 'Working'} · ${Math.round(m.elapsed_time_seconds)}s`
    save(ctx, s)
  } else if (m.type === 'result') {
    contextOf(ctx, l, m.modelUsage ?? {})
    result(ctx, l, m)
  } else if (x.type === 'system') systemMsg(ctx, l, x)
  else if (x.type === 'rate_limit_event') rateOf(ctx, s, x)
  else if (x.type === 'prompt_suggestion') (s.suggestion = str(x.suggestion).slice(0, 500), save(ctx, s))
  else if (x.type === 'auth_status') { if (x.error) note(ctx, s, `Claude Code sign-in: ${str(x.error)}`) }
  else if (x.type === 'conversation_reset') note(ctx, s, `Conversation cleared${x.reason ? ` (${str(x.reason)})` : ''}: earlier turns are no longer in Claude's context`)
  else unknownMsg(ctx, s, x)
  try { ctx.tasks.touchHandle(`claude-code:${s.id}`, l.base ?? s.step ?? 'working') } catch { /* not registered */ }
}

/** Context %: the last main-thread message's tokens over the model's window; getContextUsage() refines it while the query is open. */
function contextOf(ctx: Ctx, l: Live, mu: Record<string, ModelUsage>): void {
  const max = Object.values(mu).map((u) => u.contextWindow).find((n) => n > 0)
  if (l.ctxTokens && max) l.rec.context = { pct: Math.min(100, Math.round((l.ctxTokens / max) * 100)), tokens: l.ctxTokens, max }
  const q = l.query as Partial<Query>
  if (!q.getContextUsage) return
  void q.getContextUsage().then((u) => { l.rec.context = { pct: Math.round(u.percentage), tokens: u.totalTokens, max: u.maxTokens }; save(ctx, l.rec) }).catch(() => { /* closed: Bot-run sessions shut at turn end */ })
}
function rateOf(ctx: Ctx, s: Rec, x: Loose): void {
  const i = (x.rate_limit_info ?? {}) as { status?: string; resetsAt?: number; rateLimitType?: string; utilization?: number }
  s.rateLimit = { status: i.status ?? 'allowed', ...(i.rateLimitType ? { kind: i.rateLimitType } : {}), ...(i.resetsAt ? { resetsAt: i.resetsAt } : {}), ...(typeof i.utilization === 'number' ? { utilization: i.utilization } : {}) }
  if (i.status && i.status !== 'allowed') note(ctx, s, `Claude usage ${i.status === 'rejected' ? 'limit reached' : 'is near its limit'}${i.rateLimitType ? ` (${i.rateLimitType.replace(/_/g, ' ')})` : ''}${i.resetsAt ? `; resets ${new Date(i.resetsAt < 1e12 ? i.resetsAt * 1000 : i.resetsAt).toISOString()}` : ''}`)
  save(ctx, s)
}

/** Live (pty) sessions get no SDK result: sum the transcript's per-message usage (one line per content block, so once per message id). Tokens only: no ctx.usage.record, because the billing source (login vs API key) is unknown here and a guessed price would feed the budget. */
function transcriptTokens(file: unknown): { tokens: Rec['tokens']; last: number } | undefined {
  const root = path.resolve(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'))
  if (typeof file !== 'string' || !path.isAbsolute(file) || !file.endsWith('.jsonl') || !path.resolve(file).startsWith(root + path.sep)) return undefined // hook payload is not trusted to name any file
  const tot = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const ids = new Set<string>()
  let last = 0
  let raw: string
  try { if (fs.statSync(file).size > 50e6) return undefined; raw = fs.readFileSync(file, 'utf8') } catch { return undefined } // ponytail: whole-file read per turn, 50 MB cap; tail by offset if transcripts get huge
  for (const ln of raw.split('\n')) {
    let m: { type?: string; message?: { id?: string; usage?: Record<string, number> } }
    try { m = JSON.parse(ln) } catch { continue }
    const u = m.message?.usage
    if (m.type !== 'assistant' || !u || (m.message!.id && ids.has(m.message!.id))) continue
    if (m.message!.id) ids.add(m.message!.id)
    tot.input += u.input_tokens ?? 0
    tot.output += u.output_tokens ?? 0
    tot.cacheRead += u.cache_read_input_tokens ?? 0
    tot.cacheWrite += u.cache_creation_input_tokens ?? 0
    last = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  }
  return { tokens: tot, last }
}
/** The live terminal reports no cost: price its transcript tokens. An estimate (login vs key billing is unknown), so it feeds the per-session cap and the header, never ctx.usage. */
const estimate = (model: string | undefined, t: Rec['tokens']): number => { const p = priceOf(model ?? '') ?? FALLBACK_PRICE; return (t.input * p.in + t.output * p.out + t.cacheRead * p.cr + t.cacheWrite * p.cw) / 1e6 }
const okMode = (m?: string): CodePermissionMode | undefined => ((CODE_PERMISSION_MODES as readonly string[]).includes(m ?? '') ? (m as CodePermissionMode) : undefined)

/** Record per-model usage deltas and token totals from a result's cumulative modelUsage. */
function accrue(ctx: Ctx, l: Live, mu: Record<string, ModelUsage>): void {
  const s = l.rec
  const prev = seen.get(s.id) ?? (l.resumed ? undefined : {}) // a resumed session's first totals include earlier spend: baseline only
  const tot = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const [model, u] of Object.entries(mu)) {
    tot.input += u.inputTokens
    tot.output += u.outputTokens
    tot.cacheRead += u.cacheReadInputTokens
    tot.cacheWrite += u.cacheCreationInputTokens
    if (!prev) continue
    const p = prev[model]
    const d = (a: number, b?: number) => Math.max(0, a - (b ?? 0))
    const tokens = { input: d(u.inputTokens, p?.inputTokens), output: d(u.outputTokens, p?.outputTokens), cacheRead: d(u.cacheReadInputTokens, p?.cacheReadInputTokens), cacheWrite: d(u.cacheCreationInputTokens, p?.cacheCreationInputTokens), serverTools: d(u.webSearchRequests, p?.webSearchRequests) }
    if (Object.values(tokens).some((n) => n > 0)) ctx.usage.record({ agentId: s.agentId, source: 'claude-code', model, tokens })
  }
  seen.set(s.id, mu)
  if (Object.keys(mu).length) s.tokens = tot
}

const GIT_TAIL = 'A check not shown in its output was not run.'
const gitDown = (e: unknown): string => {
  const x = e as { code?: string; stderr?: unknown }
  return /not a git repository/i.test(String(x.stderr)) ? `Git: not in a git repo, so there is no commit count; judge the work from the files themselves. ${GIT_TAIL}` : `Git: couldn't be read (${x.code === 'ETIMEDOUT' ? 'it timed out' : 'an error'}), so there is no claim either way. ${GIT_TAIL}`
}
const gitLine = (dirty: boolean, c: string[]): string => redactSecrets(`Git: ${c.length ? `${c.length} commit${c.length > 1 ? 's' : ''} since it started (${c.slice(0, 3).join('; ')}); ` : 'no commits since it started; '}${dirty ? 'uncommitted changes remain' : 'working tree clean'}.${c.length ? '' : ' Work on files outside this repo does not show here.'} ${GIT_TAIL}`)
const gone = (): string => `Git: couldn't be read (the folder is gone), so there is no claim either way. ${GIT_TAIL}`

/** Git facts for an ended session: commits since it started and whether files are uncommitted. Read-only; says so when the folder is not a repo. Blocks the event loop while git runs: the event path uses `evidenceOfAsync`. */
export function evidenceOf(s: Rec): string {
  if (!fs.existsSync(s.cwd)) return gone()
  let dirty: boolean
  try { dirty = !!execFileSync('git', ['-C', s.cwd, 'status', '--porcelain'], { timeout: timing.gitMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() } catch (e) { return gitDown(e) }
  return gitLine(dirty, commitsSince(s.cwd, s.startedAt ?? s.createdAt))
}

/** `evidenceOf` without freezing the server: each git call is bounded by `timing.gitMs`, and nothing else waits on it. */
export async function evidenceOfAsync(s: Rec): Promise<string> {
  if (!fs.existsSync(s.cwd)) return gone()
  let dirty: boolean
  try { dirty = !!(await promisify(execFile)('git', ['-C', s.cwd, 'status', '--porcelain'], { timeout: timing.gitMs, encoding: 'utf8' })).stdout.trim() } catch (e) { return gitDown(e) }
  return gitLine(dirty, await commitsSinceAsync(s.cwd, s.startedAt ?? s.createdAt))
}

/** Phone push for a session the Bot will not be woken about (a plan Bot, or a restart). Not for an owner-opened session: it would ping every turn and eat the push budget approvals use. No worker text, no tool names. */
function pushEnded(ctx: Ctx, s: Rec, what: string): void {
  if (originOf(s) !== 'agent') return
  void Promise.resolve(ntfyNotifier.push(ctx, s.agentId, { title: 'Claude Code', message: `"${s.title}" ${what.split(/[:;]/)[0]}`, click: `boathouse://chat/${s.agentId}` })).catch(() => {})
}

const cutNote = (id: string): string => `(cut; claude_code_status ${id} has the whole text)`

/** Tell the owning Bot (hidden turn) that a session turn ended or failed, so it reports in chat. Never throws. */
export function report(ctx: Ctx, s: Rec, what: string, evidence?: string): void {
  try {
    const ended = !/^is waiting/.test(what)
    const ev = ended ? (evidence ?? evidenceOf(s)) : ''
    if (!wakeRuns(ctx, s.agentId)) { // this Bot's model refuses unattended turns: show the report, make no model call
      // The owner gets the whole stored text under a one-sentence header (the UI splits on the first newline); the Bot's note is short.
      const head = `Claude Code session "${s.title}" ${what.replace(/; claude_code_resume.*$/, '')}.`
      const body = s.lastText ?? ''
      const note = redactSecrets(head + (body ? `\n${body}` : '')) + (body.length >= LAST ? '\n\nThis report was cut at 16,384 characters; the rest is in the Coding tab.' : '') + (ev ? `\n\n${ev}` : '') // blank lines: the UI renders the body as markdown, and a bare next line would fold into a final list item or code fence
      // A tainted session's text stays out of the Bot's notes: a notice carries no taint.
      if (ended) pushEnded(ctx, s, what) // the notice and unread dot are silent on the phone
      postInstead(ctx, s.agentId, note, s.tainted ? `Claude Code session ${s.id} reported to the owner in this chat; the owner can read the report there.` : redactSecrets(`Claude Code session "${s.title}" ${what}.${body ? ` ${body.slice(0, 600)}` : ''}`) + (body.length > 600 ? ` ${cutNote(s.id)}` : '') + (ev ? ` ${ev}` : ''))
      return
    }
    const last = s.lastText ?? '(none)'
    const text = `[Claude Code] Session "${s.title}" (${s.id}) ${what}. Last message: ${redactSecrets(last.slice(0, 600))}${last.length > 600 ? ` ${cutNote(s.id)}` : ''}. ${ev ? `${ev} ` : ''}Tell the owner the result in a sentence or two. Do not start QA, a PR or a merge unless they asked.`
    void Promise.resolve(ctx.loop.sendPrompt({ agentId: s.agentId, messageId: uid(), text, initiator: 'agent', why: `Claude Code session "${s.title}" (${s.id}) ${what}`, hidden: true, queue: true, ...(s.tainted ? { inheritSources: ['claude-code'] } : {}) })).catch((e) => wakeFailed(ctx, s.agentId, `Claude Code session "${s.title}"`, e))
  } catch { /* no loop (tests) */ }
}

function result(ctx: Ctx, l: Live, r: Extract<SDKMessage, { type: 'result' }>): void {
  const s = l.rec
  const mu = r.modelUsage ?? {}
  const empty = r.total_cost_usd === 0 && r.num_turns === 0 // a zeroed result (e.g. after interrupt) must not reset totals or the usage baseline
  if (!empty) {
    s.turns += r.num_turns
    s.costUsd = Math.max(s.costUsd, r.total_cost_usd)
    accrue(ctx, l, mu)
  }
  addEvent(ctx, s.id, { kind: 'result', costUsd: r.total_cost_usd, turns: r.num_turns, durationMs: r.duration_ms, subtype: r.subtype })
  let err: string | undefined
  if (r.subtype !== 'success') err = r.errors?.length ? r.errors.join('; ') : r.subtype === 'error_max_budget_usd' ? `Budget of $${config(ctx).maxBudgetUsd} reached` : r.subtype
  else if (r.is_error) err = r.result
  if (l.interrupted && r.subtype === 'error_during_execution') err = undefined // the result of our own interrupt
  const byOwner = l.interrupted
  l.interrupted = false
  if (err) (s.error = err, note(ctx, s, `Turn ended: ${err}`))
  else delete s.error
  delete s.waiting
  delete l.base
  if (!err && !byOwner) return turnEnded(ctx, l)
  delete s.step
  l.idleAt = clock.now()
  setState(ctx, s, 'idle')
  if (!byOwner) env.report(ctx, s, err ? `failed: ${err}` : 'finished its turn')
}

/** First non-empty line of the last message, the worker row's one-line result. */
const oneLine = (t?: string): string => t?.split('\n').map((x) => x.trim()).find(Boolean)?.slice(0, 200) ?? 'Turn finished'

/** A turn ended cleanly (SDK result, Stop hook, or the watchdog saw it finish). An agent-run session is closed (Resume continues it); an owner-opened one stays live. */
function turnEnded(ctx: Ctx, l: Live, text?: string): void {
  const s = l.rec
  if (text?.trim()) s.lastText = redactSecrets(text.slice(0, LAST))
  delete s.step
  delete l.toolSince
  l.idleAt = clock.now()
  if (originOf(s) === 'agent' && !s.error) {
    finish(ctx, l, 'idle', undefined, oneLine(s.lastText))
    shut(l)
    return env.report(ctx, s, 'finished and was closed; claude_code_resume continues it')
  }
  setState(ctx, s, 'idle')
  env.report(ctx, s, 'finished its turn')
}

async function pump(ctx: Ctx, l: Live): Promise<void> {
  try {
    for await (const m of l.query) {
      try { handle(ctx, l, m) } catch (e) { log.error('claude-code', '[claude-code] message failed:', { extra: errMsg(e) }) }
    }
    finish(ctx, l, 'failed', 'The Claude Code process ended unexpectedly')
  } catch (e) {
    const err = `${cliError(e)}${l.rec.stderrTail ? `\n${l.rec.stderrTail.trim()}` : ''}`
    finish(ctx, l, 'failed', redactSecrets(ctx.vault?.scrubAll?.(err) ?? err))
  }
}

/** Deny the pending approval (so no card or inbox item stays pending), then clear it. */
function denyWaiting(ctx: Ctx, s: Rec): void {
  if (s.waiting?.approvalId) ctx.gate.settle(s.waiting.approvalId, 'deny')
  delete s.waiting
}

/** The one place a live session ends. Idempotent: stop, idle close and the generator ending may all arrive. */
function finish(ctx: Ctx, l: Live, state: 'stopped' | 'idle' | 'failed', error?: string, summary?: string): void {
  if (l.done) return
  l.done = true
  const s = l.rec
  if (livesOf(ctx).get(s.id) === l) livesOf(ctx).delete(s.id)
  s.live = false
  delete s.pid
  s.endedAt = clock.now()
  l.unwatch?.()
  denyWaiting(ctx, s)
  delete s.step
  if (state === 'failed' && error) {
    s.error = error
    note(ctx, s, `Failed: ${error.split('\n')[0]!.slice(0, 200)}`)
  }
  setState(ctx, s, state)
  try { ctx.tasks.finishHandle(`claude-code:${s.id}`, state === 'failed' ? 'failed' : state === 'stopped' ? 'cancelled' : 'done', error ?? summary, false) } catch { /* not registered */ }
  if (state === 'failed') env.report(ctx, s, `failed: ${error ?? 'unknown error'}`)
  try { tick(ctx) } catch { /* ctx closed */ }
}
function shut(l: Live): void {
  l.input.close()
  l.abort.abort()
  try { l.query.close?.() } catch { /* already closed */ }
}

// ---- admission ----
/** Below this free-memory percentage a start needs the owner's explicit confirmation. */
export const LOW_MEMORY_PCT = 20
const OFF = 'Claude Code is off. Turn it on from the Apps page'
/** E21: default global cap on live Claude Code sessions (Settings > Coding `maxSessions`). */
export { MAX_SESSIONS } // declared in store.ts (the settings schema default needs it)
/** E17: denied at every settings level, so a repo's own allow rules or hooks cannot re-allow them. */
export const DENY_RULES = ['Bash(git push --force*)', 'Bash(git push -f*)', 'Bash(git push * --force*)', 'Bash(git reset --hard*)', 'Bash(sendmail*)', 'Bash(msmtp*)', 'Bash(swaks*)', 'Bash(stripe*)']
export const REPO_RULES_WARNING = 'This repo ships its own Claude Code allow rules/hooks'
/** True when `.claude/settings(.local).json` in dir carries permissions.allow or hooks (settingSources loads them). */
export function repoShipsRules(dir: string): boolean {
  return ['settings.json', 'settings.local.json'].some((f) => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, '.claude', f), 'utf8')) as { permissions?: { allow?: unknown[] }; hooks?: unknown }
      return !!j.permissions?.allow?.length || !!j.hooks
    } catch { return false }
  })
}
/** Throws when the plugin is off or the session cap is reached; otherwise the free-memory percentage if a start must be confirmed first. */
function admit(ctx: Ctx, confirm?: boolean, agentId?: string): CodeNeedsConfirm | undefined {
  if (ctx.plugins.isOff('claude-code')) throw new HttpError(404, OFF)
  const cap = config(ctx).maxSessions ?? MAX_SESSIONS
  if (livesOf(ctx).size >= cap) throw new HttpError(429, `Claude Code is at its limit of ${cap} concurrent sessions (Settings > Coding). Stop or wait for one to finish.`)
  const level = mem.level()
  const floor = hasCodingSkill(agentId ? ctx.agents.get(agentId) : undefined) ? CODING_FREE_PCT : LOW_MEMORY_PCT
  if (level < floor && !confirm) return { needsConfirmation: true, freeMemoryPct: Math.round(level) }
}

function failNow(ctx: Ctx, s: Rec, msg: string): void {
  s.live = false
  s.error = msg
  s.endedAt = clock.now()
  note(ctx, s, `Failed: ${msg}`)
  setState(ctx, s, 'failed')
}

/** The budget hard stop, before any SDK query: throws 429 naming the limit; audited like withGuards' refusals. */
function budgetGate(ctx: Ctx, s: Rec, model?: string): void {
  const over = ctx.usage.check(s.agentId, { source: 'claude-code', model })
  if (!over) return
  ctx.audit.log('budget_refusal', s.agentId, { source: 'claude-code', message: over.message, scope: over.scope, key: over.key })
  throw new HttpError(429, over.message)
}

/** Every start and resume ends here, so the budget gate lives here. Throws before touching the SDK or the record's state. */
function spawn(ctx: Ctx, s: Rec, first: string, addDirs?: string[]): void {
  const c = config(ctx)
  budgetGate(ctx, s, s.model ?? c.model)
  if (!fs.existsSync(s.cwd)) return failNow(ctx, s, `Folder not found: ${s.cwd}`)
  let sdkEnv: Record<string, string | undefined>
  // CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: a turn's end means the session is finished, so background agents/commands would be lost
  try { sdkEnv = { ...buildEnv(ctx, c.auth), BOATHOUSE_SESSION: s.id, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: originOf(s) === 'agent' ? '1' : undefined } } catch (e) { return failNow(ctx, s, errMsg(e)) }
  let cli: string | undefined
  try { cli = env.resolveCli(c.cliPath) } catch (e) { return failNow(ctx, s, errMsg(e)) }
  const text = beginTurn(s, first)
  s.stderrTail = ''
  if (repoShipsRules(s.cwd)) note(ctx, s, REPO_RULES_WARNING)
  const model = s.model ?? c.model
  const interactive = c.interactive !== false && c.auth === 'cli' ? spawnInteractive(ctx, s, text, sdkEnv, cli, model, addDirs) : undefined // apiKey would put the key in the process list
  let l = interactive
  if (!l) {
    const abort = new AbortController()
    const input = new PushQueue<SDKUserMessage>()
    input.push(userMsg(s.sdkSessionId ? text : `<boathouse>${CARD_HINT}</boathouse>\n\n${text}`)) // new session only: no systemPrompt option, so the hint rides the first message
    const options: Options = {
      cwd: s.cwd, ...(addDirs?.length ? { additionalDirectories: addDirs } : {}), ...(s.sdkSessionId ? { resume: s.sdkSessionId } : {}), ...(model ? { model } : {}),
      permissionMode: okMode(s.permissionMode) ?? (c.permissions.mode === 'plan' ? 'plan' : 'default'), disallowedTools: DENY_RULES, canUseTool: canUseToolFor(ctx, s), includePartialMessages: true, enableFileCheckpointing: true,
      ...(s.effort ?? c.effort ? { effort: s.effort ?? c.effort } : {}), maxBudgetUsd: c.maxBudgetUsd,
      abortController: abort, stderr: (d: string) => { s.stderrTail = tailOf((s.stderrTail ?? '') + d, 4096); termAppend(ctx, s.id, d) },
      settingSources: ['user', 'project', 'local'], env: sdkEnv, ...(cli ? { pathToClaudeCodeExecutable: cli } : {}),
    }
    assertSafe(options)
    let q: Query
    try { q = env.query({ prompt: input, options }) } catch (e) { return failNow(ctx, s, cliError(e)) }
    l = { query: q, input, abort, rec: s, resumed: !!s.sdkSessionId, done: false }
  }
  const live = l
  live.activeAt = clock.now()
  livesOf(ctx).set(s.id, live)
  termRegister(ctx, {
    id: s.id, agentId: s.agentId, cli: 'Claude Code', title: s.title, startedAt: clock.now(), live: () => livesOf(ctx).has(s.id),
    seed: () => events(ctx, s.id, 0, 1000).map(codeEventText).join(''),
    ...(live.pty ? { write: (d: string) => live.pty!.write(d), resize: (cols: number, rows: number) => live.pty!.resize(cols, rows) } : {}),
  })
  s.live = true
  s.startedAt ??= clock.now()
  s.step = 'Starting'
  for (const k of ['waiting', 'error', 'endedAt'] as const) delete s[k]
  setState(ctx, s, 'running')
  try {
    ctx.tasks.start(s.agentId, 'cli', s.title, undefined, {
      handle: `claude-code:${s.id}`, sessionId: ctx.agents.get(s.agentId)?.currentSessionId, cwd: s.cwd,
      logPath: path.join(ctx.cfg.dataRoot, 'jobs', `claude-${s.id}.log`), watchPid: false,
    })
  } catch (e) { log.error('claude-code', '[claude-code] job register failed:', { extra: errMsg(e) }) }
  if (!live.pty) void pump(ctx, live)
}

/** Startup budget for the TUI's first hook (SessionStart); tests shrink it through `timing`. */
export const STARTUP_MS = 45_000
export const timing = { startupMs: STARTUP_MS, pollMs: 250, submitMs: 150, gitMs: 5000 }
const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Notification', 'Stop', 'StopFailure', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'PermissionDenied', 'TaskCreated', 'TaskCompleted']
// eslint-disable-next-line no-control-regex
/** The TUI lays words out with cursor-column moves, not spaces: CSI n G / n C become one space before everything else is stripped. */
const stripAnsi = (t: string): string => t.replace(/\x1b\[[0-9;]*[GC]/g, ' ').replace(/\x1b[_P][^\x1b]*(?:\x1b\\|$)|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<=>]*[ -/]*[@-~]|\x1b[()][A-Z0-9]/g, '').replace(/\r/g, '').replace(/[ \t]+/g, ' ')

/** One Claude Code hook payload (a JSON line from the hooks file) -> session state. */
function onHook(ctx: Ctx, l: Live, h: Record<string, unknown>): void {
  const s = l.rec
  const ev = h.hook_event_name
  if (l.done) return
  l.activeAt = clock.now()
  if (ev !== 'Notification') delete l.blocked // any real progress means the terminal prompt was answered
  if (typeof h.permission_mode === 'string') s.permissionMode = h.permission_mode
  const running = () => { if (s.state === 'waiting' || s.state === 'idle') (delete l.idleAt, setState(ctx, s, 'running')) }
  if (ev === 'SessionStart') {
    if (typeof h.session_id === 'string') s.sdkSessionId = h.session_id
    if (typeof h.model === 'string') s.model = h.model
    s.step = 'Thinking'
    delete s.error
    if (s.state === 'waiting') setState(ctx, s, 'running') // the trust prompt was answered
    else save(ctx, s, true)
  } else if (ev === 'UserPromptSubmit') {
    if (s.state === 'idle') s.turnAt = clock.now()
    delete s.error
    s.step = 'Thinking'
    running()
    save(ctx, s, true)
  } else if (ev === 'PreToolUse' && typeof h.tool_name === 'string') {
    const input = (h.tool_input && typeof h.tool_input === 'object' ? h.tool_input : {}) as Record<string, unknown>
    s.step = stepOf(s.cwd, h.tool_name, input)
    addEvent(ctx, s.id, { kind: 'tool_use', id: str(h.tool_use_id) || uid(), name: h.tool_name, input: capInput(input, h.tool_name) }) // same summary rows as the SDK path
    l.toolSince = clock.now()
    const p = EDIT.has(h.tool_name) ? pathOf(input) : undefined
    if (p) addFile(s, p)
    running()
    save(ctx, s, true)
  } else if (ev === 'PostToolUse' || ev === 'PostToolUseFailure') {
    delete l.toolSince
    if (typeof h.tool_use_id === 'string') addEvent(ctx, s.id, { kind: 'tool_result', toolUseId: h.tool_use_id, tail: tailOf(ev === 'PostToolUse' ? responseText(h.tool_response) : str(h.error), 2048), isError: ev !== 'PostToolUse' })
    if (s.state === 'waiting') (setState(ctx, s, 'running'), s.step = 'Thinking')
  } else if (ev === 'Notification') {
    if (h.notification_type !== 'permission_prompt') return
    if (s.waiting) { s.step = 'Waiting for your approval'; return save(ctx, s, true) } // a Boathouse card already asked (PermissionRequest hook)
    s.step = 'Needs your approval in the terminal'
    setState(ctx, s, 'waiting')
    env.report(ctx, s, 'is waiting for the owner to approve a step in its terminal')
  } else if (ev === 'Stop') {
    s.turns++ // no SDK result on this path: a Stop is one turn
    const t = transcriptTokens(h.transcript_path)
    if (t) {
      s.tokens = t.tokens // transcript totals include earlier turns of a resumed session
      if (t.last) { const max = /\[1m\]/i.test(s.model ?? '') ? 1_000_000 : 200_000; s.context = { pct: Math.min(100, Math.round((t.last / max) * 100)), tokens: t.last, max } }
      s.costUsd = Math.max(s.costUsd, estimate(s.model, t.tokens))
      s.costEstimated = true
    }
    if (typeof h.last_assistant_message === 'string' && h.last_assistant_message.trim()) {
      s.lastText = redactSecrets(h.last_assistant_message.slice(0, LAST))
      addEvent(ctx, s.id, { kind: 'text', text: h.last_assistant_message.slice(0, 20_000) })
    }
    const cap = config(ctx).maxBudgetUsd
    if (t && cap && s.costUsd > cap) { finish(ctx, l, 'failed', `Budget of $${cap} reached (about $${s.costUsd.toFixed(2)}, priced from the transcript)`); return shut(l) } // the SDK path's maxBudgetUsd, checked at each Stop
    turnEnded(ctx, l)
  } else if (ev === 'StopFailure') {
    const err = typeof h.error === 'string' ? h.error : 'unknown error'
    const detail = (typeof h.error_details === 'string' && h.error_details) || err
    if (typeof h.last_assistant_message === 'string' && h.last_assistant_message.trim()) s.lastText = redactSecrets(h.last_assistant_message.slice(0, LAST))
    s.error = `${/rate.?limit|usage.?limit/i.test(err) ? 'Claude usage limit reached' : 'Claude Code turn failed'}: ${detail}`
    note(ctx, s, s.error)
    delete s.step
    delete l.toolSince
    l.idleAt = clock.now()
    setState(ctx, s, 'idle')
    env.report(ctx, s, `failed: ${s.error}`)
  } else if (ev === 'SubagentStart' || ev === 'SubagentStop') note(ctx, s, `Subagent ${str(h.agent_type) || str(h.agent_id) || ''} ${ev === 'SubagentStart' ? 'started' : 'finished'}`.replace(/ {2}/, ' '))
  else if (ev === 'PreCompact') (s.step = 'Compacting the conversation', save(ctx, s, true))
  else if (ev === 'PostCompact') note(ctx, s, `Conversation compacted${h.trigger ? ` (${str(h.trigger)})` : ''}`)
  else if (ev === 'PermissionDenied') note(ctx, s, `Claude Code denied ${str(h.tool_name)}${h.reason ? ` (${str(h.reason)})` : ''}`)
  else if (ev === 'TaskCreated' || ev === 'TaskCompleted') (taskOf(ctx, s, { type: 'system', subtype: ev === 'TaskCreated' ? 'task_started' : 'task_notification', task_id: str(h.task_id) || str(h.id), description: str(h.task_subject) || str(h.subject) || str(h.description), status: 'completed' }), save(ctx, s, true))
  else if (!['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'PostToolUse', 'PostToolUseFailure'].includes(String(ev))) note(ctx, s, `Claude Code hook ${String(ev)}`) // new hook events show up without a code change
}

/**
 * Default (auth 'cli', unless interactive is false): the real `claude` TUI under tmux, so the owner can watch and type into it. Null (tmux missing, launch failed) -> the SDK path runs instead.
 * Tradeoffs, all deliberate: the CLI prompts in its terminal unless the PermissionRequest hook answers (prompts.ask -> approval or question card). Claude Code hooks (--settings) append each
 * event to a jsonl file we tail: SessionStart = ready, Stop = turn end (idle), Notification = waiting in the terminal. Steering types into the pty.
 * The pty gets `env -i` plus the stripped SDK env, never Boathouse's own credentials.
 */
function spawnInteractive(ctx: Ctx, s: Rec, text: string, e: Record<string, string | undefined>, cli: string | undefined, model: string | undefined, addDirs?: string[]): Live | undefined {
  const jobs = path.join(ctx.cfg.dataRoot, 'jobs')
  const settings = path.join(jobs, `claude-${s.id}.settings.json`)
  const hooksFile = path.join(jobs, `claude-${s.id}.hooks.jsonl`)
  const q = (x: string): string => `'${x.replace(/'/g, `'\\''`)}'`
  const cmd = `/usr/bin/tr '\\n' ' ' >> ${q(hooksFile)}; echo >> ${q(hooksFile)}`
  // PreToolUse and PermissionRequest (fires only when the TUI would prompt) ask the server and prints Claude's hook JSON, waiting for the owner up to a day.
  // No answer (curl fails, 204, server gone) = exit 0 with no output = the TUI's own prompt.
  const secret = newHookSecret(s.id)
  const permCmd = `p=$(cat); printf '%s' "$p" | /usr/bin/tr '\\n' ' ' >> ${q(hooksFile)}; echo >> ${q(hooksFile)}; printf '%s' "$p" | /usr/bin/curl -sf -m 86400 -X POST -H ${q(`x-hook-secret: ${secret}`)} --data-binary @- ${q(`http://127.0.0.1:${ctx.cfg.port}/claude-code-hook/${s.id}`)}; exit 0`
  try {
    fs.mkdirSync(jobs, { recursive: true })
    fs.writeFileSync(hooksFile, '', { mode: 0o600 })
    fs.writeFileSync(settings, JSON.stringify({ permissions: { deny: DENY_RULES }, hooks: Object.fromEntries(HOOK_EVENTS.map((ev) => [ev, [{ hooks: [{ type: 'command', command: ev === 'PermissionRequest' || ev === 'PreToolUse' ? permCmd : cmd, ...(ev === 'PermissionRequest' || ev === 'PreToolUse' ? { timeout: 86400 } : {}) }] }]])) }), { mode: 0o600 }) // carries the hook secret
    fs.chmodSync(settings, 0o600)
    fs.chmodSync(hooksFile, 0o600) // mode only applies on create
  } catch (err) { log.error('claude-code', '[claude-code] hooks setup failed:', { extra: errMsg(err) }) }
  const args = claudeArgs({ prompt: text, mode: config(ctx).permissions.mode, model, cont: !!s.startedAt, resume: s.sdkSessionId, settings, addDirs, permissionMode: okMode(s.permissionMode), effort: s.effort ?? config(ctx).effort })
  const pairs = Object.entries(ttyEnv(e)).flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${v}`]))
  const proc = env.spawnPty('env', ['-i', ...pairs, cli ?? 'claude', ...args], s.cwd)
  if (!proc) return undefined
  s.pid = proc.pid
  termSource(ctx, s.id, 'pty')
  let ready = false
  let trust = false
  let seen = ''
  const signedOut = (): boolean => /choose the text style|syntax theme|login method|not logged in|please run \/login|\/login|invalid api key|sign in/i.test(seen)
  const SIGN_IN = "Claude Code isn't signed in on this Mac. Open Terminal, run `claude`, finish setup and sign-in, then Resume this session."
  /** Last ~300 chars of the output, minus blank lines and box-drawing art. */
  const tail = (): string => seen.split('\n').map((x) => x.trim()).filter((x) => x && !/^[\s─-╿]+$/.test(x)).join('\n').slice(-300)
  proc.stdout.on('data', (b: Buffer) => {
    const d = b.toString()
    termAppend(ctx, s.id, d)
    seen = (seen + stripAnsi(d)).slice(-2000)
    if (ready || trust || !/trust\s*this\s*folder/i.test(seen)) return
    trust = true
    s.error = `Claude Code is asking whether to trust ${s.cwd}. Open this session's terminal in the Coding tab and choose \u201cYes, I trust this folder\u201d, then it starts.`
    s.step = 'Needs you: trust this folder in the terminal'
    note(ctx, s, s.error)
    setState(ctx, s, 'waiting')
    env.report(ctx, s, 'is waiting for the owner to trust the folder in its terminal')
  })
  const l: Live = { query: { interrupt: async () => proc.write('\x1b'), close: () => void proc.kill() } as unknown as Query, input: new PushQueue<SDKUserMessage>(), abort: new AbortController(), rec: s, resumed: false, done: false, pty: proc }
  let off = 0
  let buf = ''
  const poll = setInterval(() => {
    try {
      const fd = fs.openSync(hooksFile, 'r')
      try {
        const n = fs.fstatSync(fd).size
        if (n <= off) return
        const chunk = Buffer.alloc(n - off)
        fs.readSync(fd, chunk, 0, chunk.length, off)
        off = n
        buf += chunk.toString()
      } finally { fs.closeSync(fd) }
    } catch { return } // not created yet
    const lines = buf.split('\n')
    buf = lines.pop()!
    for (const ln of lines) {
      let h: Record<string, unknown>
      try { h = JSON.parse(ln) } catch { continue }
      if (h.hook_event_name === 'SessionStart') (ready = true, startup && clearTimeout(startup))
      try { onHook(ctx, l, h); beat(ctx, l.rec) } catch (err) { log.error('claude-code', '[claude-code] hook failed:', { extra: errMsg(err) }) }
    }
  }, timing.pollMs)
  poll.unref()
  const startup: NodeJS.Timeout | undefined = setTimeout(() => {
    if (ready || trust || l.done) return
    const last = tail()
    s.error = signedOut() ? SIGN_IN : `Claude Code didn't start within ${Math.round(timing.startupMs / 1000)}s. ${last ? `Last terminal output: ${last}` : 'No terminal output. Check that `claude` is signed in by running it once in Terminal.'}`
    s.step = 'Not responding'
    note(ctx, s, s.error)
    save(ctx, s, true)
    env.report(ctx, s, `failed to start: ${s.error}`)
  }, timing.startupMs)
  startup.unref()
  l.unwatch = () => (clearInterval(poll), clearTimeout(startup), dropHookSecret(s.id))
  proc.on('close', (code) => {
    if (l.done) return
    if (code !== 0) { // null = killed by a signal (node-pty reports no code then); that is a failure, not a clean end
      const out = tail()
      finish(ctx, l, 'failed', !ready && signedOut() ? SIGN_IN : `${code === null ? 'claude was killed' : `claude exited with status ${code}`}${out ? `: ${out}` : ''}`)
    }
    else { finish(ctx, l, 'idle'); env.report(ctx, s, 'ended its terminal session') }
  })
  return l
}

/** Persist the record and spawn the SDK query. The caller has already passed `admit`. */
export const startSession = async (ctx: Ctx, rec: Rec): Promise<void> => {
  sessions(ctx).put(rec)
  try { spawn(ctx, rec, rec.prompt) } catch (e) { sessions(ctx).del(rec.id); throw e } // refused (budget): leave no queued record behind
}

const slug = (t: string): string => t.toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'session'

/** Create the record (resolving repo, worktree and Bot), then start it. Shared by the routes and the Bot tool. */
export async function create(ctx: Ctx, o: { agentId: string; source: Initiator; origin?: 'user' | 'agent'; repoId: string; worktree?: string; branch?: string; prompt: string; title?: string; model?: string; resume?: string; confirm?: boolean; tainted?: boolean; parent?: Rec['parent']; forkOf?: string; effort?: CodeEffort; permissionMode?: CodePermissionMode }): Promise<Rec | CodeNeedsConfirm> {
  assertRunning(ctx)
  const ask = admit(ctx, o.confirm, o.agentId)
  if (ask) return ask
  const repo = repoOf(ctx, o.repoId)
  if (!repo) throw new HttpError(404, `No such repo "${o.repoId}"`)
  if (!ctx.agents.get(o.agentId)) throw new HttpError(404, 'No such Bot')
  if (!o.prompt.trim() && !o.resume) throw new HttpError(400, 'A prompt is needed')
  const title = (o.title?.trim() || o.prompt.trim().split('\n')[0]!.slice(0, 60) || 'Resumed session').slice(0, 200)
  const wt = o.worktree || (o.resume ? 'none' : 'new')
  let cwd = repo.path
  let branch: string | undefined
  try {
    if (wt === 'new') {
      const made = await addWorktree(repo.path, o.branch?.trim() || `${slug(title)}-${uid().slice(0, 4)}`, repo.base)
      cwd = made.path
      branch = made.branch
    } else {
      const real = (p: string) => { try { return fs.realpathSync(p) } catch { return p } }
      const hit = (await worktrees(repo.path)).find((w) => real(w.path) === real(wt === 'none' ? repo.path : wt))
      if (!hit) throw new HttpError(400, 'That folder is not a worktree of this repo')
      cwd = hit.path
      branch = hit.branch
    }
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(400, errMsg(e))
  }
  const rec: Rec = {
    id: uid(), agentId: o.agentId, repoId: repo.id, cwd, ...(branch ? { branch } : {}), title, prompt: o.prompt.trim() || 'Continue.', ...(o.model ? { model: o.model } : {}), source: o.source, origin: o.origin === 'user' ? 'user' : 'agent',
    ...(o.resume ? { sdkSessionId: o.resume } : {}), state: 'queued', live: false, parent: o.parent ?? { agentId: o.origin === 'user' ? 'owner' : o.agentId }, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: clock.now(), ...(o.tainted ? { tainted: true } : {}),
    ...(o.forkOf ? { forkOf: o.forkOf } : {}), ...(o.effort ? { effort: o.effort } : {}), ...(okMode(o.permissionMode) ? { permissionMode: o.permissionMode } : {}),
  }
  await startSession(ctx, rec)
  return sessions(ctx).get(rec.id) ?? rec
}

const need = (ctx: Ctx, id: string): Rec => {
  const s = livesOf(ctx).get(id)?.rec ?? sessions(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such session')
  return s
}

export interface Attachment { name: string; mime: string; data: string }
const BLOCK = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/
/** Files the SDK can't take as content blocks (and every file on the live terminal) land in <cwd>/.boathouse-attachments, git-ignored by its own .gitignore; the message names their paths. */
function saveFiles(cwd: string, files: Attachment[]): string[] {
  if (!files.length) return []
  const dir = path.join(cwd, '.boathouse-attachments')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, '.gitignore'), '*\n')
  return files.map((f) => { const p = path.join(dir, `${uid().slice(0, 6)}-${path.basename(f.name).replace(/[^\w.-]+/g, '_').slice(0, 80) || 'file'}`); fs.writeFileSync(p, Buffer.from(f.data, 'base64')); return p })
}
const blockOf = (f: Attachment): object => ({ type: f.mime === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: f.mime, data: f.data } })

export async function steer(ctx: Ctx, id: string, text: string, priority: 'now' | 'next' = 'now', size?: { cols: number; rows: number }, expectedTurnId?: string, files: Attachment[] = []): Promise<void> {
  assertRunning(ctx)
  const s = need(ctx, id)
  stale(s, expectedTurnId)
  const l = livesOf(ctx).get(id)
  if (!l) throw new HttpError(409, 'The session is not running; resume it first')
  if (size) { l.cols = size.cols; l.rows = size.rows; l.pty?.resize(size.cols, size.rows) }
  if (!text.trim() && !files.length) {
    if (size) return
    throw new HttpError(400, 'Nothing to send')
  }
  const refs = saveFiles(s.cwd, files.filter((f) => !!l.pty || !BLOCK.test(f.mime))).map((p) => `[Attached file saved at: ${p}]`)
  const tag = files.length ? ` (+${files.length} attachment${files.length > 1 ? 's' : ''})` : ''
  if (l.pty) {
    l.pty.write([text.trim(), ...refs].filter(Boolean).join(' ')) // typed into the TUI; it decides whether that queues or interrupts
    await new Promise((r) => setTimeout(r, timing.submitMs)) // a long chunk is taken as a paste, so the Enter must arrive separately to submit
    l.pty.write('\r')
    return note(ctx, s, `Owner: ${text.slice(0, 500)}${tag}`)
  }
  const body = [text.trim(), ...refs].filter(Boolean).join('\n')
  // Same PushQueue the turn is already reading. Nothing is killed or restarted.
  const wake = s.state === 'idle'
  const msg = userMsg(wake ? beginTurn(s, body) : body, priority, files.filter((f) => BLOCK.test(f.mime)).map(blockOf))
  l.input.push(msg)
  if (!wake) (s.lastBrief = text, save(ctx, s))
  note(ctx, s, `Owner${priority === 'next' ? ' (queued)' : ''}: ${text.slice(0, 500)}${tag}`, msg.uuid)
  if (wake) {
    delete l.idleAt
    l.activeAt = clock.now()
    s.step = 'Thinking'
    setState(ctx, s, 'running')
  }
}

export async function interrupt(ctx: Ctx, id: string, expectedTurnId?: string): Promise<void> {
  const s = need(ctx, id)
  stale(s, expectedTurnId)
  const l = livesOf(ctx).get(id)
  if (!l) throw new HttpError(409, 'The session is not running')
  if (l.pty) return void l.pty.write('\x1b') // Esc: the TUI's own interrupt
  if (s.state === 'running' || s.state === 'waiting') l.interrupted = true
  await l.query.interrupt().catch(() => {}) // the process may already be gone
  delete s.step
  denyWaiting(ctx, s)
  l.idleAt = clock.now()
  setState(ctx, s, 'idle')
}

const SAFE_ARG = /^[\w.:[\]/-]{1,100}$/
/** Settings the control may set in the session's flag layer; permissions and hooks stay out of reach (they would bypass the gate). */
const SETTINGS_OK = new Set(['effortLevel', 'fastMode', 'alwaysThinkingEnabled', 'outputStyle', 'autoCompactEnabled'])
const PTY_MODES = ['default', 'acceptEdits', 'plan']
/** Why a control has no live-terminal equivalent (Boathouse has no control channel into the TUI, only its keyboard). */
export const PTY_NO: Partial<Record<CodeControl['op'], string>> = {
  thinking: 'The live terminal has no thinking-budget control; set effort instead.',
  stopTask: 'Stop background tasks from the Terminal view (the task list there is interactive).',
  mcpToggle: 'Toggle MCP servers with /mcp in the Terminal view.',
  mcpReconnect: 'Reconnect MCP servers with /mcp in the Terminal view.',
  settings: 'Change session settings with /config in the Terminal view.',
  rewind: "Rewind a live terminal session in the Terminal view: press Esc twice for Claude Code's rewind menu.",
}
const label = (c: CodeControl): string => `${c.op}${'value' in c && c.value !== undefined ? ` ${typeof c.value === 'object' && c.value ? JSON.stringify(c.value).slice(0, 80) : String(c.value)}` : 'name' in c ? ` ${c.name}` : ''}`
const typeIn = async (l: Live, text: string): Promise<void> => { l.pty!.write(text); await new Promise((r) => setTimeout(r, timing.submitMs)); l.pty!.write('\r') }

async function ptyControl(ctx: Ctx, l: Live, c: CodeControl): Promise<unknown> {
  const s = l.rec
  switch (c.op) {
    case 'model': s.model = c.value ?? s.model; return typeIn(l, `/model ${c.value ?? 'default'}`)
    case 'effort': s.effort = c.value; return typeIn(l, `/effort ${c.value}`)
    case 'outputStyle': return typeIn(l, `/output-style ${c.value}`)
    case 'compact': case 'clear': return typeIn(l, `/${c.op}`)
    case 'reloadPlugins': return typeIn(l, '/reload-plugins')
    case 'background': return void l.pty!.write('\x02') // Ctrl+B: the TUI's own "run in background"
    case 'refreshCaps': return capsFor(ctx, s.id)
    case 'permissionMode': {
      const from = PTY_MODES.indexOf(s.permissionMode ?? 'default')
      const to = PTY_MODES.indexOf(c.value)
      if (from < 0 || to < 0) throw new HttpError(409, `The live terminal cycles default, acceptEdits and plan with Shift+Tab; switch ${from < 0 ? `from ${s.permissionMode}` : `to ${c.value}`} in the Terminal view`)
      l.pty!.write('\x1b[Z'.repeat((to - from + PTY_MODES.length) % PTY_MODES.length)) // Shift+Tab presses; the next hook's permission_mode corrects any drift
      s.permissionMode = c.value
      return
    }
    default: throw new HttpError(409, PTY_NO[c.op] ?? 'Not available in the live terminal')
  }
}

async function sdkControl(ctx: Ctx, l: Live, c: CodeControl): Promise<unknown> {
  const q = l.query
  const s = l.rec
  switch (c.op) {
    case 'model': await q.setModel(c.value); s.model = c.value ?? s.model; return
    case 'effort': await q.applyFlagSettings({ effortLevel: c.value }); s.effort = c.value; return
    case 'thinking': return q.setMaxThinkingTokens(c.value)
    case 'permissionMode': await q.setPermissionMode(c.value); s.permissionMode = c.value; return
    case 'stopTask': return q.stopTask(c.value)
    case 'background': return { moved: await q.backgroundTasks(c.value) }
    case 'mcpToggle': await q.toggleMcpServer(c.name, c.enabled); return discover(ctx, l)
    case 'mcpReconnect': await q.reconnectMcpServer(c.name); return discover(ctx, l)
    case 'settings': return q.applyFlagSettings(c.value as never)
    case 'outputStyle': return q.updateSettings('localSettings', { outputStyle: c.value })
    case 'rewind': return q.rewindFiles(c.messageId, { dryRun: c.dryRun })
    case 'reloadPlugins': await q.reloadPlugins(); return discover(ctx, l)
    case 'refreshCaps': return capsFor(ctx, s.id)
    case 'compact': case 'clear': return steer(ctx, s.id, `/${c.op}`)
  }
}

/**
 * Every session control (route, Bot tool, desktop). SDK sessions use the Query control call; the live terminal gets the keys a person would press, or a 409 naming why
 * it can't. An ended session keeps model, effort and permission mode for its next start.
 */
export async function control(ctx: Ctx, id: string, c: CodeControl): Promise<unknown> {
  const s = need(ctx, id)
  if (c.op === 'permissionMode' && !okMode(c.value)) throw new HttpError(400, `Permission mode ${String(c.value)} is not allowed: Boathouse never runs bypassPermissions or auto`)
  if ((c.op === 'model' && c.value !== undefined && !SAFE_ARG.test(c.value)) || (c.op === 'outputStyle' && !/^[\w .-]{1,60}$/.test(c.value))) throw new HttpError(400, 'Invalid value')
  if (c.op === 'settings' && Object.keys(c.value).some((k) => !SETTINGS_OK.has(k))) throw new HttpError(400, `Only ${[...SETTINGS_OK].join(', ')} can be set here`)
  const l = livesOf(ctx).get(id)
  if (!l) {
    if (c.op === 'refreshCaps') return capsFor(ctx, id)
    if (c.op === 'model') s.model = c.value
    else if (c.op === 'effort') s.effort = c.value
    else if (c.op === 'permissionMode') s.permissionMode = c.value
    else throw new HttpError(409, 'The session is not running; resume it first')
    note(ctx, s, `Control: ${label(c)} (applies when it next starts)`)
    save(ctx, s, true)
    return { ok: true, applies: 'next start' }
  }
  const out = await (l.pty ? ptyControl(ctx, l, c) : sdkControl(ctx, l, c))
  if (c.op !== 'refreshCaps' && c.op !== 'compact' && c.op !== 'clear') note(ctx, s, `Control: ${label(c)}`)
  save(ctx, s, true)
  return out ?? { ok: true }
}

/** Branch a session: SDK forkSession copies its conversation (up to `at`, an owner message uuid) into a new Claude Code session that a new Boathouse session resumes, in the same folder, on either path. */
export async function fork(ctx: Ctx, id: string, o: { at?: string; prompt?: string; source: Initiator; origin?: 'user' | 'agent' }): Promise<Rec | CodeNeedsConfirm> {
  assertRunning(ctx)
  const s = need(ctx, id)
  if (!s.sdkSessionId) throw new HttpError(409, 'This session has no Claude Code conversation to branch yet')
  const r = await env.fork(s.sdkSessionId, { dir: s.cwd, ...(o.at ? { upToMessageId: o.at } : {}) }).catch((e: unknown) => { throw new HttpError(400, `Could not branch: ${errMsg(e)}`) })
  return create(ctx, { agentId: s.agentId, source: o.source, origin: o.origin ?? 'user', repoId: s.repoId, worktree: s.cwd, prompt: o.prompt?.trim() || 'Continue from here.', title: `${s.title} (branch)`.slice(0, 200), resume: r.sessionId, forkOf: s.id, ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}), ...(s.tainted ? { tainted: true } : {}) })
}

export function rename(ctx: Ctx, id: string, title: string): Rec {
  const s = need(ctx, id)
  const t = title.trim().slice(0, 200)
  if (!t) throw new HttpError(400, 'A title is needed')
  s.title = t
  save(ctx, s, true)
  return s
}

/** Queue FYI context for the session's next turn. Never wakes it or touches the live input. */
export function queueNote(ctx: Ctx, id: string, text: string): void {
  const s = need(ctx, id)
  if (!text.trim()) throw new HttpError(400, 'Nothing to send')
  s.pendingNotes = [...(s.pendingNotes ?? []), text.trim().slice(0, 2000)].slice(-50)
  note(ctx, s, `Queued note: ${text.trim().slice(0, 500)}`)
  save(ctx, s)
}

export async function stop(ctx: Ctx, id: string): Promise<void> {
  const s = need(ctx, id)
  const l = livesOf(ctx).get(id)
  if (!l) {
    if (s.state !== 'queued') return
    s.endedAt = clock.now()
    return setState(ctx, s, 'stopped')
  }
  finish(ctx, l, 'stopped')
  shut(l)
}

/**
 * F1: Stop all. Deny the cards waiting on the owner, then interrupt (Esc / query.interrupt) every session mid-turn. Nothing is killed: stop, status and logs stay open.
 * Returns how many sessions were interrupted.
 */
export function haltSessions(ctx: Ctx): number {
  denyPendingHalted(ctx)
  let n = 0
  for (const [id, l] of livesOf(ctx)) {
    if (l.rec.state !== 'running' && l.rec.state !== 'waiting') continue
    n++
    void interrupt(ctx, id).catch(() => {}) // one session failing to interrupt must not stop the rest
  }
  return n
}

/** The attached pty's pid, for crash recovery's liveness check. */
export const livePid = (ctx: Ctx, id: string): number | undefined => livesOf(ctx).get(id)?.pty?.pid

/** `addDirs`: extra folders the resumed session may work in (recovery passes the worktree). */
export async function resume(ctx: Ctx, id: string, prompt?: string, confirm?: boolean, addDirs?: string[]): Promise<CodeNeedsConfirm | undefined> {
  assertRunning(ctx)
  const s = need(ctx, id)
  if (livesOf(ctx).has(id)) throw new HttpError(409, 'The session is already running; send it work with claude_code_steer')
  const ask = admit(ctx, confirm, s.agentId)
  if (ask) return ask
  spawn(ctx, s, prompt?.trim() || (s.sdkSessionId ? 'Continue.' : s.prompt), addDirs)
}

/** Every 15 s: close idle live sessions. When the plugin is off, every live session is stopped. */
export function tick(ctx: Ctx): void {
  const c = config(ctx)
  const now = clock.now()
  const off = ctx.plugins.isOff('claude-code')
  for (const l of [...livesOf(ctx).values()]) {
    if (off) { finish(ctx, l, 'stopped'); shut(l); continue }
    if (l.rec.state !== 'idle' || !l.idleAt || now - l.idleAt <= c.idleCloseMin * 60_000) continue
    note(ctx, l.rec, `Closed after ${c.idleCloseMin} min idle; Resume continues it`)
    finish(ctx, l, 'idle')
    shut(l)
  }
}

/** Boot: live sessions become idle and not live. */
export function recoverSessions(ctx: Ctx): void {
  for (const s of sessions(ctx).list()) {
    if (!s.live) continue
    s.live = false
    if (s.pid && pidAlive(s.pid) && env.isClaude(s.pid)) { env.kill(s.pid); note(ctx, s, 'Stopped the Claude Code process left over from before the restart') }
    delete s.pid
    const cut = s.state === 'running' || s.state === 'waiting'
    if (cut || s.state === 'idle') s.state = 'idle'
    restoreWaiting(ctx, s)
    delete s.step
    note(ctx, s, 'Server restarted; Resume continues it')
    save(ctx, s, true)
    if (cut) try { // a notice, never a wake: boot must not start a model turn
      const text = `Claude Code session "${s.title}" (${s.id}) was interrupted by a server restart. Its work is kept; ask the Bot to continue it (claude_code_resume ${s.id}) or press Resume in the Coding tab.`
      postInstead(ctx, s.agentId, text, s.tainted ? `Claude Code session ${s.id} was interrupted by a server restart; the owner was told in this chat.` : text)
      pushEnded(ctx, s, 'was interrupted by a server restart')
    } catch { /* agents or transcript not ready: the session note stays */ }
  }
}

/** Every 15 s: judge each mid-turn session by its hooks, `claude agents` and its transcript; close finished ones, surface terminal prompts, fail silent or over-long ones. Never answers a prompt. */
export async function watch(ctx: Ctx): Promise<void> {
  const ls = [...livesOf(ctx).values()].filter((l) => l.rec.state === 'running' || l.rec.state === 'waiting')
  if (!ls.length) return
  const c = config(ctx)
  const agents = ls.some((l) => l.rec.sdkSessionId) ? await watchEnv.agents(ctx) : undefined
  for (const l of ls) {
    try {
      const s = l.rec
      if (l.done || (s.state !== 'running' && s.state !== 'waiting')) continue
      const now = clock.now()
      const sid = s.sdkSessionId
      const agent = sid ? agents?.get(sid) : undefined
      const asking = !!s.waiting || !!pendingAsks.get(s)?.length
      if (l.blocked && agents && agent !== 'blocked' && !asking) { delete l.blocked; delete s.step; setState(ctx, s, 'running') }
      const v = judge({ state: s.state, asking, turnAt: s.turnAt ?? l.activeAt ?? now, activeAt: l.activeAt ?? s.turnAt ?? now, toolSince: l.toolSince, agent, transcript: sid ? watchEnv.transcript(sid) : undefined }, now, { idleMs: (c.stallMin ?? 5) * 60_000, capMs: (c.turnCapMin ?? 120) * 60_000 })
      if (v.kind === 'done') turnEnded(ctx, l, v.text)
      else if (v.kind === 'waiting') {
        if (l.blocked) continue
        l.blocked = true
        s.step = 'Needs you: answer in the terminal'
        setState(ctx, s, 'waiting')
        env.report(ctx, s, 'is waiting for the owner to answer in its terminal')
      } else if (v.kind === 'stalled' || v.kind === 'failed') {
        finish(ctx, l, 'failed', v.kind === 'stalled' ? `Stalled: ${v.reason}` : v.reason)
        shut(l)
      }
    } catch (e) { log.error('claude-code', '[claude-code] watch failed:', { extra: errMsg(e) }) }
  }
}
