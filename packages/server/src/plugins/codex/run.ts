import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { redactSecrets } from '../../redact.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodePermissions } from '@boathouse/protocol'
import { ttyEnv } from '../claude-code/runner.js'
import { childEnv, spawnTmux, termAppend, termRegister, termSource, type PtyProc } from '../claude-code/term.js'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { addWorktree, git } from '../claude-code/git.js'
import type { Proc, Sink } from '../cursor/run.js'
import { CtxWeakMap } from '../../rawctx.js'

export type { Sink }

export type CodexSandbox = 'read-only' | 'workspace-write' | 'danger-full-access'
export type CodexApproval = 'never' | 'on-request'

/** E15: Codex never runs unsandboxed. Skip on + a user-started, clean turn = workspace-write, approvals never, network off (Codex cannot push; Boathouse pushes after merge). Routine or tainted turns keep on-request. */
export const sandboxFor = (agent: { skipPermissions?: boolean } | undefined, o: { source?: string; tainted?: boolean } = {}): { sandbox: CodexSandbox; approval: CodexApproval } =>
  ({ sandbox: 'workspace-write', approval: agent?.skipPermissions && o.source === 'user' && !o.tainted ? 'never' : 'on-request' })

/**
 * codex argv. Headless: `exec --json`, approvals never (nothing can answer a prompt), prompt after `--`.
 * `exec resume` has no -s/-C (the process cwd is the worktree), so sandbox goes through -c there.
 * `interactive` runs the TUI in a pty: approvals on-request, no --json.
 */
export function codexArgs(o: { prompt: string; cwd: string; sandbox: CodexSandbox; approval?: CodexApproval; model?: string; resume?: string; interactive?: boolean }): string[] {
  const model = o.model ? ['-m', o.model] : []
  const approval = o.approval ?? (o.interactive ? 'on-request' : 'never')
  const net = o.approval && o.sandbox === 'workspace-write' ? ['-c', 'sandbox_workspace_write.network_access=false'] : []
  const cfg = ['-c', `sandbox_mode="${o.sandbox}"`, '-c', `approval_policy="${approval}"`, ...net]
  if (o.resume) return [...(o.interactive ? ['resume'] : ['exec', 'resume', '--json']), ...model, ...cfg, '--', o.resume, o.prompt]
  const flags = ['-s', o.sandbox, ...(o.interactive ? ['-a', approval] : ['-c', `approval_policy="${approval}"`]), ...net]
  return [...(o.interactive ? [] : ['exec', '--json']), ...model, ...flags, '-C', o.cwd, '--', o.prompt]
}

// ---- binary + sign-in ----

const isExe = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }

export interface BinDeps { env: NodeJS.ProcessEnv; ok: (p: string) => boolean; home: string }
const binDefaults: BinDeps = { env: process.env, ok: isExe, home: os.homedir() }

/** Absolute path of a runnable codex: BOATHOUSE_CODEX_BIN, PATH, brew, then the ChatGPT app's copy. A dangling symlink does not count. Throws when the override is set but not runnable. */
export function resolveCodexBin(deps: Partial<BinDeps> = {}): string | undefined {
  const d = { ...binDefaults, ...deps }
  const o = d.env.BOATHOUSE_CODEX_BIN?.trim()
  if (o) {
    if (!path.isAbsolute(o) || !d.ok(o)) throw new Error(`Codex CLI not found at ${o} (BOATHOUSE_CODEX_BIN). Fix the path or unset it.`)
    return o
  }
  const dirs = (d.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((x) => path.join(x, 'codex'))
  return [...dirs, '/opt/homebrew/bin/codex', '/usr/local/bin/codex', path.join(d.home, '.local/bin/codex'), '/Applications/ChatGPT.app/Contents/Resources/codex'].find((p) => path.isAbsolute(p) && d.ok(p))
}

export interface CodexLogin { installed: boolean; loggedIn: boolean; /** 'ChatGPT', 'API key' or 'other'. Never the CLI's raw text. */ method?: string }

/** `codex login status`, reduced to yes/no and a method word. Output is never returned, so no token can leak through it. */
export function loginStatus(bin = resolveCodexBin()): Promise<CodexLogin> {
  if (!bin) return Promise.resolve({ installed: false, loggedIn: false })
  return new Promise((resolve) => {
    execFile(bin, ['login', 'status'], { timeout: 8000, encoding: 'utf8' }, (err, out, errOut) => {
      if (err) return resolve({ installed: true, loggedIn: false })
      const t = `${out}\n${errOut}`
      resolve({ installed: true, loggedIn: /logged in/i.test(t), method: /chatgpt/i.test(t) ? 'ChatGPT' : /api key/i.test(t) ? 'API key' : 'other' })
    })
  })
}

// ---- JSONL events ----

export interface Parsed {
  sessionId?: string
  files: string[]
  lines: string[]
  ok?: boolean
  error?: string
  /** Summed over `turn.completed` events: input excludes the cached part. */
  usage?: { input: number; cached: number; output: number }
}

const empty = (): Parsed => ({ files: [], lines: [] })
const SHELL = /^(?:\/bin\/)?(?:zsh|bash|sh) -lc /

/** Fold one stdout line. Non-JSON text is kept as output and is never turned into a status. */
export function ingest(state: Parsed, line: string): Parsed {
  const t = line.trim()
  if (!t) return state
  let j: Record<string, unknown>
  try { j = JSON.parse(t) as Record<string, unknown> } catch {
    return { ...state, lines: [...state.lines, t].slice(-40) }
  }
  const add = (s: string) => ({ ...state, lines: [...state.lines, s].slice(-40) })
  const item = (j.item ?? {}) as Record<string, unknown>
  const msg = (v: unknown) => (typeof v === 'string' ? v : (v as { message?: unknown } | undefined)?.message)
  switch (j.type) {
    case 'thread.started':
      return typeof j.thread_id === 'string' ? { ...state, sessionId: j.thread_id } : state
    case 'turn.completed': {
      const u = (j.usage ?? {}) as Record<string, unknown>, n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0)
      const cached = n(u.cached_input_tokens), p = state.usage ?? { input: 0, cached: 0, output: 0 }
      return { ...state, ok: state.ok === false ? false : true, usage: { input: p.input + Math.max(0, n(u.input_tokens) - cached), cached: p.cached + cached, output: p.output + n(u.output_tokens) } }
    }
    case 'turn.failed':
      return { ...state, ok: false, error: String(msg(j.error) || 'codex reported an error') }
    case 'error':
      return { ...state, error: String(msg(j.message) || 'codex reported an error') }
    case 'item.started': case 'item.completed': {
      const done = j.type === 'item.completed'
      if (item.type === 'agent_message' && done && typeof item.text === 'string' && item.text.trim()) return add(item.text.trim())
      if (item.type === 'command_execution') {
        const cmd = String(item.command ?? '').replace(SHELL, '').replace(/^(['"])(.*)\1$/s, '$2')
        if (!done) return add(`$ ${cmd}`.slice(0, 300))
        return typeof item.exit_code === 'number' && item.exit_code !== 0 ? add(`$ ${cmd} (exit ${item.exit_code})`.slice(0, 300)) : state
      }
      if (item.type === 'file_change' && done) {
        const paths = ((item.changes as { path?: unknown }[] | undefined) ?? []).flatMap((c) => (typeof c.path === 'string' ? [c.path] : []))
        const files = [...state.files]
        for (const p of paths) if (!files.includes(p)) files.push(p)
        return { ...state, files: files.slice(0, 50), lines: paths.length ? [...state.lines, `edited ${paths.join(', ')}`.slice(0, 300)].slice(-40) : state.lines }
      }
      if (item.type === 'mcp_tool_call' && !done) return add(`tool ${String(item.server ?? '')}.${String(item.tool ?? '')}`)
      if (item.type === 'web_search' && !done) return add(`search: ${String(item.query ?? '')}`.slice(0, 300))
      return state
    }
    default: return state
  }
}

/** What the main agent may repeat: git status and the run's own lines. */
export function reportOf(p: Parsed, exitCode: number, gitFiles: string[]): string {
  const failed = exitCode !== 0 || p.ok === false
  return redactSecrets([
    failed ? `codex failed (exit ${exitCode}${p.error ? `: ${p.error}` : ''})` : 'codex finished',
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
    exitCode !== 0 ? `codex exited (exit ${exitCode})` : 'codex finished (interactive terminal session)',
    'Session: none (interactive runs print no session id, so a follow-up cannot use resume)',
    gitFiles.length ? `Files changed:\n${gitFiles.map((f) => `- ${f}`).join('\n')}` : 'Files changed: none in git status',
    'Run output: see the Terminal in the Computer pane; it was not captured as text.',
    'Report only this. If a check is not shown here, it was not run.',
  ].join('\n')
}

// ---- runs ----

export interface Job {
  agentId: string
  repo: string
  prompt: string
  /** Unset = Codex's own configured default. */
  model?: string
  sandbox: CodexSandbox
  approval?: CodexApproval
  title: string
  resume?: string
  taskId: string
  /** Run the TUI in a pty (owner can watch and type) instead of `exec --json`. Needs tmux; without it the run is headless. */
  interactive?: boolean
  term?: { cols: number; rows: number }
  onSpawn?(proc: Proc & { pid?: number }, cwd: string): void
}

interface Hooks {
  spawn(cmd: string, args: string[], cwd: string, term?: { cols: number; rows: number }): Proc
  spawnPty?(cmd: string, args: string[], cwd: string, term?: { cols: number; rows: number }): PtyProc | null
  worktree(repo: string, name: string): Promise<string>
  gitFiles(cwd: string): Promise<string[]>
  cwdFor(sessionId: string): string | undefined
  remember(sessionId: string, cwd: string): void
  /** Absolute codex path; tests omit it. */
  bin?(): string
}

const remembered = new Map<string, string>()

export const hooks: Hooks = {
  // ponytail: headless is a plain pipe with stdin closed ('ignore'); codex exec waits on an open stdin. Progress lines are mirrored to the terminal log by spawnOne.
  spawn: (cmd, args, cwd, term) => spawn(cmd, args, {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...childEnv(), ...(term ? { COLUMNS: String(term.cols), LINES: String(term.rows) } : {}) } as NodeJS.ProcessEnv, // no inherited API keys or tokens
  }) as ChildProcess,
  spawnPty: (cmd, args, cwd, term) => (process.env.NODE_TEST_CONTEXT !== undefined || process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? null : spawnTmux('env', ['-i', ...Object.entries(ttyEnv(childEnv())).flatMap(([k, v]) => (v === undefined ? [] : [`${k}=${v}`])), cmd, ...args], cwd, term?.cols, term?.rows)), // tests never open a real TUI
  worktree: async (repo, name) => (await addWorktree(repo, name, 'HEAD', '.codex')).path,
  gitFiles: async (cwd) => (await git(cwd, ['status', '--porcelain'])).split('\n').map((l) => l.slice(3).trim()).filter(Boolean),
  cwdFor: (id) => remembered.get(id),
  remember: (id, cwd) => { remembered.set(id, cwd) },
  bin: () => resolveCodexBin() ?? 'codex',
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
  model?: string
  sandbox: CodexSandbox
  approval?: CodexApproval
  title: string
  cols?: number
  rows?: number
  interactive?: boolean
  pendingOwner: (Job & { cwd: string })[]
}

const byCtx = new CtxWeakMap<Map<string, Live>>()
const livesOf = (ctx: Ctx) => byCtx.get(ctx) ?? (byCtx.set(ctx, new Map()), byCtx.get(ctx)!)
const ownerLines = new CtxWeakMap<Map<string, string[]>>()
const linesOf = (ctx: Ctx) => ownerLines.get(ctx) ?? (ownerLines.set(ctx, new Map()), ownerLines.get(ctx)!)
const slug = (t: string) => t.toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'codex'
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
    agentId: live.agentId, repo: live.cwd, cwd: live.cwd, prompt: text, sandbox: live.sandbox, approval: live.approval, title: live.title, taskId: live.taskId,
    ...(live.model ? { model: live.model } : {}), ...(live.sessionId ? { resume: live.sessionId } : {}), ...(live.cols && live.rows ? { term: { cols: live.cols, rows: live.rows } } : {}),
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

/** Owner text for a live codex run. Typed into the TUI when interactive; otherwise queued and started with `exec resume` when the process exits. */
export function ownerInput(ctx: Ctx, taskId: string, text?: string, size?: { cols: number; rows: number }): void {
  const live = liveByTask(ctx, taskId)
  if (!live) throw new HttpError(409, 'The session is not running')
  if (size) applySize(live, size.cols, size.rows)
  const t = text?.trim() ?? ''
  if (!t) {
    if (size) return
    throw new HttpError(400, 'Nothing to send')
  }
  if (live.interactive && live.proc.write) return live.proc.write(`${t}\r`)
  const cur = linesOf(ctx).get(taskId) ?? []
  cur.push(t.slice(0, 500))
  linesOf(ctx).set(taskId, cur.slice(-50))
  termAppend(ctx, taskId, `${t.slice(0, 500)}\r\n`)
  const job = ownerJob(live, t)
  if (!live.sessionId) live.pendingOwner.push(job)
  else live.queue.unshift({ job, sink: quietSink(), owner: true })
}

/** One process per Bot. A follow-up is queued and started later with `exec resume`. */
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
  const bin = h.bin?.() ?? 'codex'
  const o = { prompt: job.prompt, cwd: job.cwd, sandbox: job.sandbox, approval: job.approval, model: job.model, resume: job.resume }
  const pty = job.interactive ? h.spawnPty?.(bin, codexArgs({ ...o, interactive: true }), job.cwd, job.term) ?? null : null
  const proc: Proc = pty ?? h.spawn(bin, codexArgs(o), job.cwd, job.term)
  if (pty) termSource(ctx, job.taskId, 'pty')
  job.onSpawn?.(proc, job.cwd)
  const live: Live = { cwd: job.cwd, sessionId: job.resume, queue: [], proc, taskId: job.taskId, agentId: job.agentId, model: job.model, sandbox: job.sandbox, approval: job.approval, title: job.title, cols: job.term?.cols, rows: job.term?.rows, interactive: !!pty, pendingOwner: [] }
  livesOf(ctx).set(job.agentId, live)
  termRegister(ctx, {
    id: job.taskId, agentId: job.agentId, cli: 'Codex', title: job.title, startedAt: Date.now(),
    live: () => livesOf(ctx).get(job.agentId)?.taskId === job.taskId,
    ...(pty ? { write: (d: string) => live.proc.write?.(d), resize: (c: number, r: number) => live.proc.resize?.(c, r) } : {}),
  })
  let parsed = empty()
  let buf = ''
  let last = 0
  let shown = 0
  const take = (line: string) => {
    parsed = ingest(parsed, line)
    if (parsed.sessionId && parsed.sessionId !== live.sessionId) { live.sessionId = parsed.sessionId; h.remember(parsed.sessionId, job.cwd); flushOwner(live) }
    const bit = parsed.lines.at(-1)
    if (bit && Date.now() - last >= 250) { last = Date.now(); sink.progress(bit) }
    // Headless: the terminal log shows readable lines, not raw JSON.
    if (!pty) { for (const l of parsed.lines.slice(Math.max(shown, parsed.lines.length - 40))) termAppend(ctx, job.taskId, `${l}\r\n`); shown = parsed.lines.length }
  }
  proc.stdout?.on('data', (b: Buffer) => {
    if (pty) return void termAppend(ctx, job.taskId, b.toString()) // a TUI prints a screen, not JSON
    buf += b.toString()
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1) }
  })
  // stderr is noise (model cache, reconnects): kept for a non-zero exit, never a failure on its own.
  let err = ''
  proc.stderr?.on('data', (b: Buffer) => { const s = b.toString(); err = (err + s).slice(-2000); if (pty) termAppend(ctx, job.taskId, s) })
  let settled = false
  const settle = (code: number) => {
    if (settled) return
    settled = true
    if (buf.trim()) take(buf)
    // Codex bills its own login (ChatGPT plan or key), so the row is 'subscription' ($0 here); interactive runs print no JSON, so they count as a zero-token call.
    try { ctx.usage?.record({ agentId: job.agentId, source: 'codex', model: `openai:${job.model ?? 'codex'}`, billing: 'subscription', tokens: { input: parsed.usage?.input ?? 0, output: parsed.usage?.output ?? 0, cacheRead: parsed.usage?.cached ?? 0, cacheWrite: 0, serverTools: 0 } }) } catch { /* the ledger never fails a run */ }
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

/** Pause the one live run for this Bot. */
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
