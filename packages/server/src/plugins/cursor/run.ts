import { spawn, type ChildProcess } from 'node:child_process'
import { redactSecrets } from '../../redact.js'
import { childEnv, spawnPtyAny, termAppend, termRegister, termSource, type PtyProc } from '../claude-code/term.js'
import { DEFAULT_MODEL } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { addWorktree, git } from '../claude-code/git.js'
import { CtxWeakMap } from '../../rawctx.js'

export const DEFAULT_CURSOR_MODEL = 'grok-4.7-high'

/** Bare model id from the Bot, else from settings, else the Cursor default. The product default (Claude) is not a Cursor model. */
export function cursorModel(agentModel?: string, settingsModel?: string): string {
  const pick = (m?: string) => (!m || m === DEFAULT_MODEL ? '' : (m.split(':').pop()?.trim() ?? ''))
  return pick(agentModel) || pick(settingsModel) || DEFAULT_CURSOR_MODEL
}

/**
 * cursor-agent argv. Default is non-interactive: the prompt is an argument and stdin is not used.
 * `interactive` drops -p/--output-format so the TUI runs in a pty; --force only when `force` (E15: Bot Skip on, user source, clean turn); without it prompts surface in the terminal.
 */
export function cursorArgs(o: { prompt: string; model: string; resume?: string; format?: 'stream-json' | 'text'; interactive?: boolean; force?: boolean }): string[] {
  const f = o.force ? ['--force'] : []
  if (o.interactive) return [...f, '--model', o.model, ...(o.resume ? ['--resume', o.resume] : []), '--', o.prompt]
  return ['-p', ...f, '--output-format', o.format ?? 'stream-json', '--model', o.model, ...(o.resume ? ['--resume', o.resume] : []), '--', o.prompt]
}

/** E15: --force (commands run unsandboxed, no prompts) only on the Bot's Skip, a user-started turn and a clean one. */
export const forceFor = (agent: { skipPermissions?: boolean } | undefined, run: { source?: string; tainted?: boolean }): boolean => !!agent?.skipPermissions && run.source === 'user' && !run.tainted

export interface Parsed {
  sessionId?: string
  files: string[]
  lines: string[]
  ok?: boolean
  error?: string
  /** From a `result` event's `usage`, when cursor-agent sends one (unverified; Anthropic-style keys). */
  usage?: { input: number; cached: number; output: number }
}

const empty = (): Parsed => ({ files: [], lines: [] })

function textOf(j: Record<string, unknown>): string {
  if (typeof j.result === 'string') return j.result.trim()
  const msg = j.message as { content?: { type?: string; text?: string }[] } | undefined
  const parts = msg?.content?.flatMap((c) => (c.type === 'text' && c.text ? [c.text.trim()] : [])) ?? []
  if (parts.length) return parts.join('\n')
  if (typeof j.text === 'string') return j.text.trim()
  return ''
}

function takePaths(v: unknown, add: (p: string) => void): void {
  if (!v || typeof v !== 'object') return
  if (Array.isArray(v)) { for (const x of v) takePaths(x, add); return }
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string' && /path|file/i.test(k) && val.length > 0 && val.length < 300 && !val.includes('\n')) add(val)
    else takePaths(val, add)
  }
}

/** Fold one stdout line. Non-JSON text is kept as output and is never turned into a status. */
export function ingest(state: Parsed, line: string): Parsed {
  const t = line.trim()
  if (!t) return state
  let j: Record<string, unknown>
  try { j = JSON.parse(t) as Record<string, unknown> } catch {
    return { ...state, lines: [...state.lines, t].slice(-40) }
  }
  const sessionId = (typeof j.session_id === 'string' && j.session_id) || state.sessionId
  const files = [...state.files]
  takePaths(j, (p) => { if (!files.includes(p)) files.push(p) })
  const bit = textOf(j)
  const lines = bit ? [...state.lines, bit].slice(-40) : state.lines
  let ok = state.ok
  let error = state.error
  if (j.type === 'result') {
    ok = j.subtype !== 'error' && j.is_error !== true
    if (!ok) error = bit || 'cursor-agent reported an error'
  }
  let usage = state.usage
  if (j.type === 'result' && j.usage && typeof j.usage === 'object') {
    const u = j.usage as Record<string, unknown>, n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0)
    usage = { input: n(u.input_tokens ?? u.inputTokens), cached: n(u.cache_read_input_tokens ?? u.cacheReadTokens), output: n(u.output_tokens ?? u.outputTokens) }
  }
  return { sessionId, files: files.slice(0, 50), lines, ok, error, ...(usage ? { usage } : {}) }
}

/** What the main agent may repeat: git status and the run's own lines. */
export function reportOf(p: Parsed, exitCode: number, gitFiles: string[]): string {
  const failed = exitCode !== 0 || p.ok === false
  return redactSecrets([
    failed ? `cursor-agent failed (exit ${exitCode}${p.error ? `: ${p.error}` : ''})` : 'cursor-agent finished',
    p.sessionId ? `Session: ${p.sessionId}` : 'Session: none printed',
    gitFiles.length ? `Files changed:\n${gitFiles.map((f) => `- ${f}`).join('\n')}` : 'Files changed: none in git status',
    'Run output:',
    p.lines.join('\n') || '(no output)',
    'Report only this. If a check is not in the run output, it was not run.',
  ].join('\n'))
}

/** An interactive run prints a TUI, not JSON: report git and the exit code, not scraped screen text. */
export function reportInteractive(exitCode: number, gitFiles: string[]): string {
  return [
    exitCode !== 0 ? `cursor-agent exited (exit ${exitCode})` : 'cursor-agent finished (interactive terminal session)',
    'Session: none (interactive runs print no session id, so a follow-up cannot use resume)',
    gitFiles.length ? `Files changed:\n${gitFiles.map((f) => `- ${f}`).join('\n')}` : 'Files changed: none in git status',
    'Run output: see the Terminal in the Computer pane; it was not captured as text.',
    'Report only this. If a check is not shown here, it was not run.',
  ].join('\n')
}

export interface Proc {
  pid?: number
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  /** Present only when a test or a future pty supplies one. Production stdin stays closed so -p does not wait on it. */
  resize?(cols: number, rows: number): void
  /** Keystrokes into the pty. Only an interactive run has it. */
  write?(data: string): void
  kill(signal?: NodeJS.Signals): boolean
  on(ev: 'close', fn: (code: number | null) => void): void
  on(ev: 'error', fn: (err: Error) => void): void
}

export interface Job {
  agentId: string
  repo: string
  prompt: string
  model: string
  title: string
  resume?: string
  /** Pass --force (run commands without asking). Set only by `go` from the E15 rule. */
  force?: boolean
  taskId: string
  /** Run the TUI in a pty (owner can watch and type) instead of -p. Needs tmux; without it the run is non-interactive. */
  interactive?: boolean
  /** Owner viewport, applied to the follow-up process. The live -p process has no pty to resize. */
  term?: { cols: number; rows: number }
  onSpawn?(proc: Proc & { pid?: number }, cwd: string): void
}

export interface Sink {
  progress(line: string): void
  finish(ok: boolean, summary: string): void
  signal: AbortSignal
}

interface Hooks {
  spawn(cmd: string, args: string[], cwd: string, term?: { cols: number; rows: number }): Proc
  /** A real pty (tmux), or null when there is none. Optional so a test hook can omit it. */
  spawnPty?(cmd: string, args: string[], cwd: string, term?: { cols: number; rows: number }): PtyProc | null
  worktree(repo: string, name: string): Promise<string>
  gitFiles(cwd: string): Promise<string[]>
  cwdFor(sessionId: string): string | undefined
  remember(sessionId: string, cwd: string): void
}

const remembered = new Map<string, string>()

/** Scrubbed env for cursor-agent; its own API key is the one credential it may need. */
export function cursorEnv(term?: { cols: number; rows: number }, base: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const e = childEnv(base)
  if (base.CURSOR_API_KEY) e.CURSOR_API_KEY = base.CURSOR_API_KEY
  if (term) { e.COLUMNS = String(term.cols); e.LINES = String(term.rows) }
  return e
}

export const hooks: Hooks = {
  // ponytail: stdin stays closed. cursor-agent -p takes the prompt as an argument and would block if stdin were a pipe. Owner text is queued and started with --resume after this process exits.
  // ponytail: tmux+script when tmux exists (real pty, pane log). Otherwise a pipe; the caller tees it to the same log.
  spawn: (cmd, args, cwd, term) => spawnPtyAny(cmd, args, cwd, term?.cols, term?.rows, cursorEnv(term)) ?? (spawn(cmd, args, {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    env: cursorEnv(term) as NodeJS.ProcessEnv,
  }) as ChildProcess),
  spawnPty: (cmd, args, cwd, term) => (process.env.NODE_TEST_CONTEXT !== undefined || process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? null : spawnPtyAny(cmd, args, cwd, term?.cols, term?.rows, cursorEnv(term))), // tests never open a real TUI
  worktree: async (repo, name) => (await addWorktree(repo, name, 'HEAD', '.cursor')).path,
  gitFiles: async (cwd) => (await git(cwd, ['status', '--porcelain'])).split('\n').map((l) => l.slice(3).trim()).filter(Boolean),
  cwdFor: (id) => remembered.get(id),
  remember: (id, cwd) => { remembered.set(id, cwd) },
}

interface Queued { job: Job & { cwd: string }; sink: Sink; owner?: boolean }
interface Live {
  paused?: boolean
  cwd: string
  sessionId?: string
  queue: Queued[]
  proc: Proc
  taskId: string
  agentId: string
  model: string
  force?: boolean
  title: string
  cols?: number
  rows?: number
  /** The TUI runs in a pty: no JSON, no session id; owner text is typed into it. */
  interactive?: boolean
  pendingOwner: (Job & { cwd: string })[]
}

const byCtx = new CtxWeakMap<Map<string, Live>>()
const livesOf = (ctx: Ctx) => byCtx.get(ctx) ?? (byCtx.set(ctx, new Map()), byCtx.get(ctx)!)
const ownerLines = new CtxWeakMap<Map<string, string[]>>()
const linesOf = (ctx: Ctx) => ownerLines.get(ctx) ?? (ownerLines.set(ctx, new Map()), ownerLines.get(ctx)!)
const slug = (t: string) => t.toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'cursor'
const quietSink = (): Sink => ({ signal: new AbortController().signal, progress() {}, finish() {} })

function liveByTask(ctx: Ctx, taskId: string): Live | undefined {
  for (const l of livesOf(ctx).values()) if (l.taskId === taskId) return l
  return undefined
}

/** What the coding page shows: owner lines, and whether that task's process is still the live one. */
export function runView(ctx: Ctx, taskId: string): { live: boolean; lines: string[] } {
  return { live: !!liveByTask(ctx, taskId), lines: linesOf(ctx).get(taskId) ?? [] }
}

function ownerJob(live: Live, text: string): Job & { cwd: string } {
  return {
    agentId: live.agentId, repo: live.cwd, cwd: live.cwd, prompt: text, model: live.model, force: live.force, title: live.title, taskId: live.taskId,
    ...(live.sessionId ? { resume: live.sessionId } : {}), ...(live.cols && live.rows ? { term: { cols: live.cols, rows: live.rows } } : {}),
  }
}

function applySize(live: Live, cols: number, rows: number): void {
  live.cols = cols
  live.rows = rows
  live.proc.resize?.(cols, rows)
  const term = { cols, rows }
  for (const q of live.queue) if (q.owner) q.job.term = term
  for (const j of live.pendingOwner) j.term = term
}

function flushOwner(live: Live): void {
  if (!live.sessionId || !live.pendingOwner.length) return
  for (const job of live.pendingOwner.splice(0).reverse()) {
    job.resume = live.sessionId
    live.queue.unshift({ job, sink: quietSink(), owner: true })
  }
}

/**
 * Owner text for a live cursor run. It does not kill the process or touch its stdin.
 * The line is queued and started with --resume when this process exits on its own.
 */
export function ownerInput(ctx: Ctx, taskId: string, text?: string, size?: { cols: number; rows: number }): void {
  const live = liveByTask(ctx, taskId)
  if (!live) throw new HttpError(409, 'The session is not running')
  if (size) applySize(live, size.cols, size.rows)
  const t = text?.trim() ?? ''
  if (!t) {
    if (size) return
    throw new HttpError(400, 'Nothing to send')
  }
  if (live.interactive && live.proc.write) return live.proc.write(`${t}\r`) // typed into the TUI like any keystrokes
  const cur = linesOf(ctx).get(taskId) ?? []
  cur.push(t.slice(0, 500))
  linesOf(ctx).set(taskId, cur.slice(-50))
  termAppend(ctx, taskId, `${t.slice(0, 500)}\r\n`)
  const job = ownerJob(live, t)
  if (!live.sessionId) live.pendingOwner.push(job)
  else live.queue.unshift({ job, sink: quietSink(), owner: true })
}

/** One process per Bot. A follow-up is queued and started later with --resume. Stdin is not a pipe. */
export async function beginRun(ctx: Ctx, job: Job, sink: Sink, h: Hooks = hooks): Promise<'started' | 'queued'> {
  const live = livesOf(ctx).get(job.agentId)
  if (live) {
    live.queue.push({ job: { ...job, cwd: live.cwd, resume: job.resume || live.sessionId }, sink })
    return 'queued'
  }
  const cwd = job.resume ? h.cwdFor(job.resume) : await h.worktree(job.repo, `${slug(job.title)}-${uid().slice(0, 4)}`)
  if (!cwd) throw new Error(`No worktree for session ${job.resume}. Start a run in that repo first.`)
  spawnOne(ctx, { ...job, cwd }, sink, h)
  return 'started'
}

function spawnOne(ctx: Ctx, job: Job & { cwd: string }, sink: Sink, h: Hooks): void {
  if (sink.signal.aborted) return sink.finish(false, 'Cancelled')
  const pty = job.interactive ? h.spawnPty?.('cursor-agent', cursorArgs({ prompt: job.prompt, model: job.model, resume: job.resume, interactive: true, force: job.force }), job.cwd, job.term) ?? null : null
  const proc: Proc = pty ?? h.spawn('cursor-agent', cursorArgs({ prompt: job.prompt, model: job.model, resume: job.resume, force: job.force }), job.cwd, job.term)
  if ((proc as { pty?: boolean }).pty) termSource(ctx, job.taskId, 'pty')
  job.onSpawn?.(proc, job.cwd)
  const live: Live = { cwd: job.cwd, sessionId: job.resume, queue: [], proc, taskId: job.taskId, agentId: job.agentId, model: job.model, force: job.force, title: job.title, cols: job.term?.cols, rows: job.term?.rows, interactive: !!pty, pendingOwner: [] }
  livesOf(ctx).set(job.agentId, live)
  termRegister(ctx, {
    id: job.taskId, agentId: job.agentId, cli: 'Cursor', title: job.title, startedAt: Date.now(),
    live: () => livesOf(ctx).get(job.agentId)?.taskId === job.taskId,
    ...(pty ? { write: (d: string) => live.proc.write?.(d), resize: (c: number, r: number) => live.proc.resize?.(c, r) } : {}),
  })
  let parsed = empty()
  let buf = ''
  let last = 0
  const take = (line: string) => {
    parsed = ingest(parsed, line)
    if (parsed.sessionId) { live.sessionId = parsed.sessionId; h.remember(parsed.sessionId, job.cwd); flushOwner(live) }
    const bit = parsed.lines.at(-1)
    if (bit && Date.now() - last >= 250) { last = Date.now(); sink.progress(bit) }
  }
  proc.stdout?.on('data', (b: Buffer) => {
    termAppend(ctx, job.taskId, b.toString())
    buf += b.toString()
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1) }
  })
  let err = ''
  proc.stderr?.on('data', (b: Buffer) => { const s = b.toString(); err = (err + s).slice(-2000); termAppend(ctx, job.taskId, s) })
  let settled = false
  const settle = (code: number) => {
    if (settled) return
    settled = true
    if (buf.trim()) take(buf)
    // Cursor bills its own subscription ($0 here). No usage in the output (interactive, or none sent) = a zero-token row, so the run still counts.
    try { ctx.usage?.record({ agentId: job.agentId, source: 'cursor', model: `cursor:${job.model}`, billing: 'subscription', tokens: { input: parsed.usage?.input ?? 0, output: parsed.usage?.output ?? 0, cacheRead: parsed.usage?.cached ?? 0, cacheWrite: 0, serverTools: 0 } }) } catch { /* the ledger never fails a run */ }
    livesOf(ctx).delete(job.agentId)
    const done = (files: string[]) => {
      const summary = (live.interactive ? reportInteractive(code, files) : reportOf(parsed, code, files)) + (err.trim() && code !== 0 ? `\nstderr:\n${redactSecrets(err.trim())}` : '')
      sink.finish(code === 0 && parsed.ok !== false, summary)
      pump(ctx, live, h)
    }
    void h.gitFiles(job.cwd).then(done).catch((e) => done([`git status failed: ${errMsg(e)}`]))
  }
  proc.on('close', (code) => settle(code ?? 1))
  proc.on('error', (e) => { err = errMsg(e); settle(127) })
  sink.signal.addEventListener('abort', () => proc.kill('SIGTERM'), { once: true })
}

/** Pause the one live run for this Bot. Coding keeps a single process per Bot, so that is the newest. */
export function pauseLive(ctx: Ctx, agentId: string): boolean {
  const live = livesOf(ctx).get(agentId)
  if (!live || live.paused) return false
  live.paused = true
  live.proc.kill('SIGSTOP')
  return true
}

/** Undo pauseLive once memory recovers. Returns whether a paused run was continued. */
export function resumeLive(ctx: Ctx, agentId: string): boolean {
  const live = livesOf(ctx).get(agentId)
  if (!live?.paused) return false
  live.paused = false
  live.proc.kill('SIGCONT')
  return true
}

function pump(ctx: Ctx, prev: Live, h: Hooks): void {
  const next = prev.queue.shift()
  if (!next) return
  if (next.sink.signal.aborted) { // cancelled or halted while queued: a listener on an aborted signal never fires, so never spawn it
    next.sink.finish(false, 'Cancelled')
    pump(ctx, prev, h)
    return
  }
  const resume = next.job.resume || prev.sessionId
  if (!resume) {
    next.sink.finish(false, 'The run printed no session id, so the follow-up was not started. Nothing was typed into a terminal.')
    pump(ctx, prev, h)
    return
  }
  const rest = prev.queue.splice(0)
  spawnOne(ctx, { ...next.job, resume, cwd: prev.cwd }, next.sink, h)
  livesOf(ctx).get(next.job.agentId)?.queue.push(...rest)
}
