import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

/** In-memory scrollback. A live pty's pipe and a session without one share this. */
export const TERM_CAP = 512 * 1024
export const TERM_PAGE = 32 * 1024

interface Buf { text: string; base: number; seeded: boolean; pty: boolean }
const maps = new WeakMap<Ctx, Map<string, Buf>>()
const of = (ctx: Ctx) => maps.get(ctx) ?? (maps.set(ctx, new Map()), maps.get(ctx)!)
const buf = (ctx: Ctx, id: string): Buf => of(ctx).get(id) ?? (of(ctx).set(id, { text: '', base: 0, seeded: false, pty: false }), of(ctx).get(id)!)

export const termReady = (ctx: Ctx, id: string): boolean => !!of(ctx).get(id)?.seeded

export function termSource(ctx: Ctx, id: string, source: 'pty' | 'log'): void {
  buf(ctx, id).pty = source === 'pty'
}

/** Append bytes. Drops the front past TERM_CAP so a long session cannot grow without bound. */
export function termAppend(ctx: Ctx, id: string, chunk: string): void {
  if (!chunk) return
  const b = buf(ctx, id)
  b.seeded = true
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

/** One event as terminal text. Status rows are not output. */
export function codeEventText(e: Pick<CodeEvent, 'kind'> & { text?: string; name?: string; input?: unknown; tail?: string }): string {
  if (e.kind === 'text' || e.kind === 'note') return e.text ? (e.text.endsWith('\n') ? e.text : `${e.text}\n`) : ''
  if (e.kind === 'tool_use') return `\x1b[2m${e.name ?? 'tool'}\x1b[0m ${JSON.stringify(e.input ?? '').slice(0, 200)}\r\n`
  if (e.kind === 'tool_result') return e.tail ? (e.tail.endsWith('\n') ? e.tail : `${e.tail}\n`) : ''
  return ''
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** tmux new-session argv. `script -q -F` is the pty; the log is the pane from byte 0. */
export function tmuxArgs(name: string, cwd: string, log: string, cmd: string, args: string[], cols: number, rows: number): string[] {
  const line = ['script', '-q', '-F', log, cmd, ...args].map(q).join(' ')
  return ['new-session', '-d', '-s', name, '-c', cwd, '-x', String(cols), '-y', String(rows), line]
}

export interface PtyProc {
  pid?: number
  pty: true
  stdout: PassThrough
  stderr: PassThrough
  resize(cols: number, rows: number): void
  kill(signal?: NodeJS.Signals): boolean
  on(ev: 'close', fn: (code: number | null) => void): void
  on(ev: 'error', fn: (err: Error) => void): void
}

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
