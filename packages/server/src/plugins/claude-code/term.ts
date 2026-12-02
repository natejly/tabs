import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { SECRET_ENV_NAME, type CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'

/** A copy of the environment for an agent CLI child: no Anthropic keys, nothing credential-named, and none of a parent Claude Code session's identity (CLAUDE_CODE_CHILD_SESSION stops the child persisting its transcript, so --resume fails). */
export function childEnv(base: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const e = { ...base }
  delete e.ANTHROPIC_API_KEY
  delete e.CLAUDE_KEY
  const gk = Object.keys(e).filter((k) => /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)) // a git config set is kept whole or dropped whole
  const dropGit = gk.some((k) => k.startsWith('GIT_CONFIG_VALUE_') && /(TOKEN|SECRET|PASSWORD|PASSWD|authorization|bearer|^(ghp|gho|github_pat|sk)[-_])/i.test(e[k] ?? ''))
  for (const k of Object.keys(e)) if (gk.includes(k) ? dropGit : /^(CLAUDECODE|CLAUDE_PID|CLAUDE_JOB_DIR|AI_AGENT|CLAUDE_EFFORT|CLAUDE_CODE_(DISABLE_BACKGROUND_TASKS|ENTRYPOINT|SESSION_ID|CHILD_SESSION|SESSION_ATTENDED|EXECPATH|REMOTE_SESSION_ID|CONTAINER_ID|MESSAGING_.*))$/.test(k) || /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|_SK$|_DSN$|_CREDENTIALS$)/i.test(k) || k === 'KUBECONFIG' || (/^BOATHOUSE_/.test(k) && k !== 'BOATHOUSE_SESSION') || /:\/\/[^/\s:@]+:[^/\s@]+@/.test(e[k] ?? '')) delete e[k]
  return e
}

/** In-memory scrollback. A live pty's pipe and a session without one share this. */
export const TERM_CAP = 512 * 1024
export const TERM_PAGE = 32 * 1024

interface Buf { text: string; base: number; seeded: boolean; pty: boolean }
const maps = new CtxWeakMap<Map<string, Buf>>()
const of = (ctx: Ctx) => maps.get(ctx) ?? (maps.set(ctx, new Map()), maps.get(ctx)!)
const buf = (ctx: Ctx, id: string): Buf => of(ctx).get(id) ?? (of(ctx).set(id, { text: '', base: 0, seeded: false, pty: false }), of(ctx).get(id)!)

export const termReady = (ctx: Ctx, id: string): boolean => !!of(ctx).get(id)?.seeded

/** A real pty owns this buffer: only its raw bytes may go in. */
export const termIsPty = (ctx: Ctx, id: string): boolean => !!of(ctx).get(id)?.pty

export function termSource(ctx: Ctx, id: string, source: 'pty' | 'log'): void {
  buf(ctx, id).pty = source === 'pty'
}

const listeners = new CtxWeakMap<Map<string, Set<(chunk: string) => void>>>()
/** Live output as it is appended (the websocket). Returns the unsubscribe. */
export function termSubscribe(ctx: Ctx, id: string, fn: (chunk: string) => void): () => void {
  const m = listeners.get(ctx) ?? (listeners.set(ctx, new Map()), listeners.get(ctx)!)
  const set = m.get(id) ?? (m.set(id, new Set()), m.get(id)!)
  set.add(fn)
  return () => { set.delete(fn) }
}

/** Replay for a new websocket: the whole buffer and the offset the next chunk continues from. */
export function termSnapshot(ctx: Ctx, id: string): { text: string; next: number; pty: boolean } {
  const b = of(ctx).get(id)
  return { text: b?.text ?? '', next: b ? b.base + b.text.length : 0, pty: !!b?.pty }
}

/** Append bytes. Drops the front past TERM_CAP so a long session cannot grow without bound. */
export function termAppend(ctx: Ctx, id: string, chunk: string): void {
  if (!chunk) return
  const b = buf(ctx, id)
  b.seeded = true
  for (const f of listeners.get(ctx)?.get(id) ?? []) f(chunk)
  if (chunk.length >= TERM_CAP) {
    b.base += b.text.length + (chunk.length - TERM_CAP)
    b.text = chunk.slice(-TERM_CAP)
    return
  }
  b.text += chunk
  if (b.text.length > TERM_CAP) {
    const drop = b.text.length - TERM_CAP
    b.text = b.text.slice(drop)
    b.base += drop
  }
}

/** First read of a session that never wrote a buffer (already running, or restarted). */
export function termSeed(ctx: Ctx, id: string, text: string): void {
  if (termReady(ctx, id)) return
  buf(ctx, id).seeded = true
  termAppend(ctx, id, text)
}

export function termRead(ctx: Ctx, id: string, after: number): { text: string; next: number; reset: boolean; source: 'pty' | 'log' } {
  const b = of(ctx).get(id) ?? { text: '', base: 0, seeded: false, pty: false }
  const source = b.pty ? 'pty' as const : 'log' as const
  if (after < b.base || after > b.base + b.text.length) {
    const text = b.text.slice(0, TERM_PAGE)
    return { text, next: b.base + text.length, reset: true, source }
  }
  const start = after - b.base
  const text = b.text.slice(start, start + TERM_PAGE)
  return { text, next: after + text.length, reset: false, source }
}

const SHIPS_NOTE = /^(?:Ships as a branch only|Not pushed: |Will go up as a pull request)/
/** What a tool call was about as one readable line: its command, path or pattern, else the raw JSON. */
export function inputLine(input: unknown): string {
  const o = input && typeof input === 'object' ? input as Record<string, unknown> : undefined
  const k = o && ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description'].find((x) => typeof o[x] === 'string' && o[x])
  return (k ? String(o![k]).split('\n')[0]! : JSON.stringify(input ?? '')).slice(0, 200)
}

/** One event as terminal text. Status rows are not output. */
export function codeEventText(e: Pick<CodeEvent, 'kind'> & { text?: string; name?: string; input?: unknown; tail?: string }): string {
  if (e.kind === 'note' && SHIPS_NOTE.test(e.text ?? '')) return '' // bookkeeping about pushing, not output
  if (e.kind === 'text' || e.kind === 'note') return e.text ? (e.text.endsWith('\n') ? e.text : `${e.text}\n`) : ''
  if (e.kind === 'tool_use') return `\x1b[2m${e.name ?? 'tool'}\x1b[0m ${inputLine(e.input)}\r\n`
  if (e.kind === 'tool_result') return e.tail ? (e.tail.endsWith('\n') ? e.tail : `${e.tail}\n`) : ''
  return ''
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** tmux new-session argv (then status off). `script -q -F` is the pty; the log is the pane from byte 0. */
export function tmuxArgs(name: string, cwd: string, log: string, cmd: string, args: string[], cols: number, rows: number): string[] {
  const line = ['script', '-q', '-F', log, cmd, ...args].map(q).join(' ')
  // No tmux status row: the pane is the whole window, so the TUI's rows match the xterm's after a resize.
  return ['new-session', '-d', '-s', name, '-c', cwd, '-x', String(cols), '-y', String(rows), line, ';', 'set-option', '-t', name, 'status', 'off']
}

const SPECIAL: Record<string, string> = {
  '\r': 'Enter', '\n': 'Enter', '\x7f': 'BSpace', '\x1b': 'Escape', '\t': 'Tab', '\x1b[Z': 'BTab',
  '\x1b[A': 'Up', '\x1b[B': 'Down', '\x1b[C': 'Right', '\x1b[D': 'Left', '\x1bOA': 'Up', '\x1bOB': 'Down', '\x1bOC': 'Right', '\x1bOD': 'Left',
  '\x1b[H': 'Home', '\x1b[F': 'End', '\x1b[3~': 'DC', '\x1b[5~': 'PageUp', '\x1b[6~': 'PageDown',
}

/**
 * `tmux send-keys` argv lists for raw terminal input (what xterm's onData emits): text goes literal (-l), control bytes and
 * arrow/home/end sequences become named keys. Unknown escape sequences are dropped rather than typed as text.
 * ponytail: no mouse or bracketed-paste markers; add the xterm `\x1b[200~` pair if multi-line paste into Claude misbehaves.
 */
export function sendKeysArgs(name: string, data: string): string[][] {
  const out: string[][] = []
  let keys: string[] = []
  const flush = () => { if (keys.length) out.push(['send-keys', '-t', name, ...keys]); keys = [] }
  for (const m of data.match(/\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-D]|\x1b|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f\x1b]+/g) ?? []) {
    const named = SPECIAL[m] ?? (m.length === 1 && m.charCodeAt(0) < 32 ? `C-${String.fromCharCode(m.charCodeAt(0) + 96)}` : undefined)
    if (named) keys.push(named)
    else if (m[0] === '\x1b') continue
    else { flush(); out.push(['send-keys', '-t', name, '-l', '--', m]) }
  }
  flush()
  return out
}

export interface PtyProc {
  pid?: number
  pty: true
  /** Raw terminal input (keystrokes) into the pty. */
  write(data: string): void
  stdout: PassThrough
  stderr: PassThrough
  resize(cols: number, rows: number): void
  kill(signal?: NodeJS.Signals): boolean
  on(ev: 'close', fn: (code: number | null) => void): void
  on(ev: 'error', fn: (err: Error) => void): void
}

type NodePty = typeof import('node-pty')
let nodePty: NodePty | null | undefined
function loadNodePty(): NodePty | null {
  if (nodePty !== undefined) return nodePty
  try {
    const req = createRequire(import.meta.url)
    const mod = req('node-pty') as NodePty
    // npm/electron-builder drop the exec bit on the prebuilt spawn-helper; without it every spawn fails with posix_spawnp.
    const dir = path.dirname(req.resolve('node-pty/package.json'))
    for (const d of ['build/Release', 'build/Debug', `prebuilds/${process.platform}-${process.arch}`]) {
      try { fs.chmodSync(path.join(dir, d, 'spawn-helper'), 0o755) } catch { /* not in this layout */ }
    }
    nodePty = mod
  } catch { nodePty = null }
  return nodePty
}

/** Scrubbed env for a node-pty child. */
export const ptyEnv = (): Record<string, string> => ({ ...childEnv(), TERM: 'xterm-256color' }) as Record<string, string>

/** A real pty via node-pty (N-API, so one binary serves Node and Electron). Null when it will not load or spawn; callers fall back to tmux. */
export function spawnNodePty(cmd: string, args: string[], cwd: string, cols = 120, rows = 40, env?: Record<string, string>): PtyProc | null {
  const np = loadNodePty()
  if (!np) return null
  let p: import('node-pty').IPty
  try {
    p = np.spawn(cmd, args, { name: 'xterm-256color', cols, rows, cwd, env: env ? { ...env, TERM: 'xterm-256color' } : ptyEnv() })
  } catch { return null }
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  let ended = false
  const closeFns: ((code: number | null) => void)[] = []
  p.onData((d) => { if (!ended) stdout.write(d) })
  p.onExit((e) => {
    if (ended) return
    ended = true
    stdout.end()
    for (const f of closeFns) f(e.signal ? null : e.exitCode)
  })
  return {
    pid: p.pid, pty: true, stdout, stderr,
    write(data) { if (!ended) try { p.write(data) } catch { /* gone */ } },
    resize(c, r) { try { p.resize(c, r) } catch { /* gone */ } },
    kill(signal) {
      if (signal === 'SIGSTOP' || signal === 'SIGCONT') { try { process.kill(p.pid, signal); return true } catch { return false } }
      try { p.kill(signal); return true } catch { return false }
    },
    on(ev, fn) { if (ev === 'close') closeFns.push(fn as (code: number | null) => void); else void fn },
  }
}

/** tmux argv wrapper: `env -i` + the given vars, never secrets (argv is visible in `ps`). Tmux fallback relies on the CLI's own login. */
export function tmuxEnvCmd(cmd: string, args: string[], env: Record<string, string | undefined>): [string, string[]] {
  const pairs = Object.entries(env).flatMap(([k, v]) => (v === undefined || SECRET_ENV_NAME.test(k) ? [] : [`${k}=${v}`]))
  return ['env', ['-i', ...pairs, cmd, ...args]]
}

/** node-pty first (env passed privately), tmux when it is unavailable. Without env, cmd runs as given. */
export const spawnPtyAny = (cmd: string, args: string[], cwd: string, cols?: number, rows?: number, env?: Record<string, string | undefined>): PtyProc | null =>
  spawnNodePty(cmd, args, cwd, cols, rows, env && (Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as Record<string, string>))
  ?? (env ? spawnTmux(...tmuxEnvCmd(cmd, args, env), cwd, cols, rows) : spawnTmux(cmd, args, cwd, cols, rows))

/**
 * Spawn under tmux when it is installed. Null falls back to a plain pipe (the caller tees that to the log).
 * ponytail: one shared follower interval per process. Per-session is enough; cursor runs one process per Bot.
 */
export function spawnTmux(cmd: string, args: string[], cwd: string, cols = 120, rows = 40): PtyProc | null {
  try { execFileSync('tmux', ['-V'], { stdio: 'ignore', timeout: 2000 }) } catch { return null }
  const name = `bh${Math.random().toString(16).slice(2, 10)}`
  const log = path.join(os.tmpdir(), `${name}.log`)
  try { execFileSync('tmux', tmuxArgs(name, cwd, log, cmd, args, cols, rows), { timeout: 8000 }) } catch {
    try { execFileSync('tmux', ['kill-session', '-t', name], { stdio: 'ignore', timeout: 2000 }) } catch { /* never started */ }
    return null
  }
  const stdout = new PassThrough()
  const stderr = new PassThrough()
  let pos = 0
  let ended = false
  let pid: number | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const closeFns: ((code: number | null) => void)[] = []
  try {
    const p = execFileSync('tmux', ['display-message', '-p', '-t', name, '#{pane_pid}'], { encoding: 'utf8', timeout: 2000 }).trim()
    pid = Number(p) || undefined
  } catch { /* pane pid is only for SIGSTOP */ }
  const finish = (code: number | null) => {
    if (ended) return
    ended = true
    if (timer) clearInterval(timer)
    try { execFileSync('tmux', ['kill-session', '-t', name], { stdio: 'ignore', timeout: 2000 }) } catch { /* already gone */ }
    try { fs.unlinkSync(log) } catch { /* never created */ }
    stdout.end()
    for (const f of closeFns) f(code)
  }
  timer = setInterval(() => {
    try {
      const st = fs.statSync(log)
      if (st.size > pos) {
        const fd = fs.openSync(log, 'r')
        const chunk = Buffer.alloc(st.size - pos)
        fs.readSync(fd, chunk, 0, chunk.length, pos)
        fs.closeSync(fd)
        pos = st.size
        stdout.write(chunk)
      }
    } catch { /* log not created yet */ }
    try {
      const dead = execFileSync('tmux', ['display-message', '-p', '-t', name, '#{pane_dead}'], { encoding: 'utf8', timeout: 2000 }).trim()
      if (dead !== '1') return
      const status = execFileSync('tmux', ['display-message', '-p', '-t', name, '#{pane_dead_status}'], { encoding: 'utf8', timeout: 2000 }).trim()
      finish(status === '' ? 0 : Number(status) || 0)
    } catch { finish(1) }
  }, 100)
  timer.unref?.()
  return {
    pid, pty: true, stdout, stderr,
    write(data) { if (!ended) for (const a of sendKeysArgs(name, data)) { try { execFileSync('tmux', a, { stdio: 'ignore', timeout: 2000 }) } catch { /* gone */ } } },
    resize(c, r) { try { execFileSync('tmux', ['resize-window', '-t', name, '-x', String(c), '-y', String(r)], { stdio: 'ignore', timeout: 2000 }) } catch { /* gone */ } },
    kill(signal) {
      if (signal === 'SIGSTOP' || signal === 'SIGCONT') {
        if (!pid) return false
        try { process.kill(pid, signal); return true } catch { return false }
      }
      finish(null)
      return true
    },
    on(ev, fn) { if (ev === 'close') closeFns.push(fn as (code: number | null) => void); else void fn },
  }
}

/** Every coding terminal this process knows (any CLI), for the Computer pane. Entries outlive their process so an ended session stays readable until restart. */
export interface TermEntry {
  id: string
  agentId: string
  /** "Claude Code", "Cursor"... */
  cli: string
  title: string
  startedAt: number
  live(): boolean
  /** Present only when the CLI runs in a real pty; headless sessions are watch-only. */
  write?(data: string): void
  resize?(cols: number, rows: number): void
  /** Optional veto on typing (a read-only view). Missing = the owner may always type; the routes are owner-only, so phones and other devices watch. Co-input: nothing holds the session. */
  canWrite?(): boolean
  /** Scrollback for a session that never wrote a buffer. */
  seed?(): string
}
const registries = new CtxWeakMap<Map<string, TermEntry>>()
const regOf = (ctx: Ctx) => registries.get(ctx) ?? (registries.set(ctx, new Map()), registries.get(ctx)!)
export const termRegister = (ctx: Ctx, e: TermEntry): void => {
  const r = regOf(ctx)
  r.set(e.id, e)
  if (r.size > 40) for (const [k, v] of r) { if (r.size <= 40) break; if (!v.live()) r.delete(k) }
  // Scrollback (up to TERM_CAP each) of ended sessions: keep the 20 newest buffers, oldest ended ones go first; a seed refills one that is read again.
  const bufs = of(ctx)
  if (bufs.size > 20) for (const k of bufs.keys()) { if (bufs.size <= 20) break; if (!r.get(k)?.live()) bufs.delete(k) }
}
export const termEntry = (ctx: Ctx, id: string): TermEntry | undefined => regOf(ctx).get(id)
export const termList = (ctx: Ctx, agentId?: string): TermEntry[] => [...regOf(ctx).values()].filter((e) => !agentId || e.agentId === agentId).sort((a, b) => b.startedAt - a.startedAt)
