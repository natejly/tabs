import { spawn, type ChildProcess } from 'node:child_process'
import { spawnTmux, termAppend, termSource } from '../claude-code/term.js'
import { DEFAULT_MODEL } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { addWorktree, git } from '../claude-code/git.js'

export const DEFAULT_CURSOR_MODEL = 'grok-4.7-high'

/** Bare model id from the Bot, else from settings, else the Cursor default. The product default (Claude) is not a Cursor model. */
export function cursorModel(agentModel?: string, settingsModel?: string): string {
  const pick = (m?: string) => (!m || m === DEFAULT_MODEL ? '' : (m.split(':').pop()?.trim() ?? ''))
  return pick(agentModel) || pick(settingsModel) || DEFAULT_CURSOR_MODEL
}

/** Non-interactive cursor-agent. The prompt is an argument. Stdin is not used. */
export function cursorArgs(o: { prompt: string; model: string; resume?: string; format?: 'stream-json' | 'text' }): string[] {
  return ['-p', '--force', '--output-format', o.format ?? 'stream-json', '--model', o.model, ...(o.resume ? ['--resume', o.resume] : []), '--', o.prompt]
}

export interface Parsed {
  sessionId?: string
  files: string[]
  lines: string[]
  ok?: boolean
  error?: string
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
  return { sessionId, files: files.slice(0, 50), lines, ok, error }
}

/** What the main agent may repeat: git status and the run's own lines. */
export function reportOf(p: Parsed, exitCode: number, gitFiles: string[]): string {
  const failed = exitCode !== 0 || p.ok === false
  return [
    failed ? `cursor-agent failed (exit ${exitCode}${p.error ? `: ${p.error}` : ''})` : 'cursor-agent finished',
    p.sessionId ? `Session: ${p.sessionId}` : 'Session: none printed',
    gitFiles.length ? `Files changed:\n${gitFiles.map((f) => `- ${f}`).join('\n')}` : 'Files changed: none in git status',
    'Run output:',
    p.lines.join('\n') || '(no output)',
    'Report only this. If a check is not in the run output, it was not run.',
  ].join('\n')
}

interface Proc {
  pid?: number
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  /** Present only when a test or a future pty supplies one. Production stdin stays closed so -p does not wait on it. */
  resize?(cols: number, rows: number): void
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
  taskId: string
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
  worktree(repo: string, name: string): Promise<string>
  gitFiles(cwd: string): Promise<string[]>
  cwdFor(sessionId: string): string | undefined
  remember(sessionId: string, cwd: string): void
}

const remembered = new Map<string, string>()

export const hooks: Hooks = {
  // ponytail: stdin stays closed. cursor-agent -p takes the prompt as an argument and would block if stdin were a pipe. Owner text is queued and started with --resume after this process exits.
  // ponytail: tmux+script when tmux exists (real pty, pane log). Otherwise a pipe; the caller tees it to the same log.
  spawn: (cmd, args, cwd, term) => spawnTmux(cmd, args, cwd, term?.cols, term?.rows) ?? (spawn(cmd, args, {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    ...(term ? { env: { ...process.env, COLUMNS: String(term.cols), LINES: String(term.rows) } } : {}),
  }) as ChildProcess),
  worktree: async (repo, name) => (await addWorktree(repo, name, 'HEAD', '.cursor')).path,
  gitFiles: async (cwd) => (await git(cwd, ['status', '--porcelain'])).split('\n').map((l) => l.slice(3).trim()).filter(Boolean),
  cwdFor: (id) => remembered.get(id),
  remember: (id, cwd) => { remembered.set(id, cwd) },
}

interface Queued { job: Job & { cwd: string }; sink: Sink; owner?: boolean }
interface Live {
  cwd: string
  sessionId?: string
  queue: Queued[]
  proc: Proc
  taskId: string
  agentId: string
  model: string
  title: string
  cols?: number
  rows?: number
  pendingOwner: (Job & { cwd: string })[]
}

const byCtx = new WeakMap<Ctx, Map<string, Live>>()
const livesOf = (ctx: Ctx) => byCtx.get(ctx) ?? (byCtx.set(ctx, new Map()), byCtx.get(ctx)!)
const ownerLines = new WeakMap<Ctx, Map<string, string[]>>()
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
    agentId: live.agentId, repo: live.cwd, cwd: live.cwd, prompt: text, model: live.model, title: live.title, taskId: live.taskId,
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
  const proc = h.spawn('cursor-agent', cursorArgs({ prompt: job.prompt, model: job.model, resume: job.resume }), job.cwd, job.term)
  if ((proc as { pty?: boolean }).pty) termSource(ctx, job.taskId, 'pty')
  job.onSpawn?.(proc, job.cwd)
  const live: Live = { cwd: job.cwd, sessionId: job.resume, queue: [], proc, taskId: job.taskId, agentId: job.agentId, model: job.model, title: job.title, cols: job.term?.cols, rows: job.term?.rows, pendingOwner: [] }
  livesOf(ctx).set(job.agentId, live)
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
    livesOf(ctx).delete(job.agentId)
    const done = (files: string[]) => {
      const summary = reportOf(parsed, code, files) + (err.trim() && code !== 0 ? `\nstderr:\n${err.trim()}` : '')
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
  if (!live) return false
  live.proc.kill('SIGSTOP')
  return true
}

function pump(ctx: Ctx, prev: Live, h: Hooks): void {
  const next = prev.queue.shift()
  if (!next) return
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
