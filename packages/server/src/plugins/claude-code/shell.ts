import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { PassThrough } from 'node:stream'
import type { AuthorizedBy } from '@boathouse/protocol'
import type { Bridge } from '../../bridge.js'
import { spawnRemote, type RemoteProcess } from '../../bridge-spawn.js'
import { ptyEnv, spawnPtyAny, type PtyProc } from './term.js'
import { absolutePath } from './worktreefiles.js'
import { shimEnv } from './browsershim.js'
import { redactSecrets } from '../../redact.js'

/** Test seam: the stream that carries a remote shell. */
export const remoteShell = { spawn: spawnRemote }

/** A shell on another computer: its daemon owns the pty (`spawn` with `pty`), this wraps the stream as a PtyProc. A refusal or an offline machine is printed into the terminal. */
function remotePty(bridge: Bridge, r: { machineId: string; cwd: string; cols: number; rows: number; authorizedBy: AuthorizedBy; env?: Record<string, string> }): PtyProc {
  const p: RemoteProcess = remoteShell.spawn(bridge, { machineId: r.machineId, command: '$SHELL', args: ['-l'], lookup: true, cwd: r.cwd, env: { TERM: 'xterm-256color', ...r.env }, pty: { cols: r.cols, rows: r.rows }, authorizedBy: r.authorizedBy, onStderr: () => {} })
  const stdout = new PassThrough()
  p.stdout.on('data', (d: string) => stdout.write(d))
  p.on('error', (e: Error) => { stdout.write(`\r\n\x1b[31m${e.message}\x1b[0m\r\n`) })
  const closeFns: ((code: number | null) => void)[] = []
  p.on('exit', (code: number | null) => { stdout.end(); for (const f of closeFns) f(code) })
  return {
    pty: true, stdout, stderr: new PassThrough(),
    write: (d) => { if (!p.stdin.destroyed) p.stdin.write(d, () => {}) },
    resize: (c, rows) => p.resize(c, rows),
    kill: (sig) => p.kill(sig === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM'),
    on(ev, fn) { if (ev === 'close') closeFns.push(fn as (code: number | null) => void); else void fn },
  }
}

/**
 * The owner's own terminals in a session worktree (T3's per-thread terminals) and project-script runs.
 * Deliberately NOT in term.ts's TermEntry registry: that one is listed and read by `/api/coding/terminals` for any paired device and is the Computer pane's
 * source, and nothing here may be reachable that way. A Bot reaches one only through termhand.ts, after the owner handed that terminal to it (`bots`); the owner-gated routes in viewroutes.ts import the rest.
 * Every spawn is argv with cwd = the worktree: no shell string is built from any input.
 */
export const SHELL_CAP = 512 * 1024
export const PER_SESSION = 4
export const TOTAL = 12
const KEEP_ENDED_MS = 10 * 60_000
/** A terminal restored from disk after a server restart keeps its history this long. */
const KEEP_RESTORED_MS = 24 * 3600_000
const SAVE_DEBOUNCE_MS = 250

export interface OwnerShell {
  id: string
  sessionId: string
  kind: 'shell' | 'script'
  title: string
  /** The package.json script a `script` terminal runs. */
  script?: string
  cwd?: string
  startedAt: number
  /** The computer it runs on, when that is not the server (its daemon holds the pty). */
  machine?: { id: string; label: string }
  /** Present while running. */
  pty?: PtyProc
  text: string
  base: number
  exitCode?: number | null
  endedAt?: number
  subs: Set<(chunk: string) => void>
  /** Bots the owner handed this terminal to (termhand.ts): they may read its output and type while `claude` runs in it. Owner-only until then. */
  bots?: string[]
  /** Of those, Bots handed it as a plain shell (no claude running then): they may type commands into the shell itself. */
  shellBots?: string[]
  /** Loaded from disk after a server restart: history only, the shell itself is gone. */
  restored?: boolean
}
const maps = new CtxWeakMap<Map<string, OwnerShell>>()
const all = (ctx: Ctx): Map<string, OwnerShell> => maps.get(ctx) ?? (maps.set(ctx, restoreAll(ctx)), maps.get(ctx)!)

// Scrollback on disk (T3 keeps it across server restarts): <dataRoot>/shells/<id>.json, written 250 ms after output. Bots handed a terminal are not persisted: the hand-off dies with the server.
const dirOf = (ctx: Ctx) => path.join(ctx.cfg.dataRoot, 'shells')
const fileOf = (ctx: Ctx, id: string) => path.join(dirOf(ctx), `${id}.json`)
type Saved = Pick<OwnerShell, 'id' | 'sessionId' | 'kind' | 'title' | 'script' | 'cwd' | 'startedAt' | 'machine' | 'text' | 'base'>
const pendingSave = new Map<string, { flush: () => void; cancel: () => void }>()
export function saveShell(ctx: Ctx, sh: OwnerShell): void {
  const write = (): void => {
    pendingSave.delete(sh.id)
    const { id, sessionId, kind, title, script, cwd, startedAt, machine, text, base } = sh
    const saved: Saved = { id, sessionId, kind, title, script, cwd, startedAt, machine, text: redactSecrets(text), base } // what was printed (env, cat .env) stays out of the file; the live buffer is untouched
    try {
      fs.mkdirSync(dirOf(ctx), { recursive: true, mode: 0o700 })
      const tmp = `${fileOf(ctx, id)}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600 })
      fs.renameSync(tmp, fileOf(ctx, id))
    } catch { /* a full disk loses history, not the terminal */ }
  }
  if (!pendingSave.has(sh.id)) { const t = setTimeout(write, SAVE_DEBOUNCE_MS); t.unref(); pendingSave.set(sh.id, { flush: () => { clearTimeout(t); write() }, cancel: () => clearTimeout(t) }) }
}
const dropFile = (ctx: Ctx, id: string): void => { pendingSave.get(id)?.cancel(); pendingSave.delete(id); try { fs.rmSync(fileOf(ctx, id), { force: true }) } catch { /* gone */ } }
function restoreAll(ctx: Ctx): Map<string, OwnerShell> {
  const m = new Map<string, OwnerShell>()
  let names: string[] = []
  try { names = fs.readdirSync(dirOf(ctx)).filter((n) => /^sh[0-9a-f]+\.json$/.test(n)) } catch { return m }
  for (const n of names) {
    try {
      const f = path.join(dirOf(ctx), n)
      const d = JSON.parse(fs.readFileSync(f, 'utf8')) as Saved
      if (typeof d.id !== 'string' || typeof d.sessionId !== 'string' || typeof d.text !== 'string') continue
      m.set(d.id, { ...d, base: Number(d.base) || 0, text: d.text.slice(-SHELL_CAP), subs: new Set(), exitCode: null, endedAt: fs.statSync(f).mtimeMs, restored: true })
    } catch { /* a torn file is skipped */ }
  }
  return m
}

/** Where the owner's login shell lives: $SHELL when it is an executable absolute path, else zsh, bash or sh. */
export function loginShell(env: Record<string, string | undefined> = process.env): string {
  for (const c of [env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh']) {
    if (c && c.startsWith('/')) { try { fs.accessSync(c, fs.constants.X_OK); return c } catch { /* next */ } }
  }
  return '/bin/sh'
}

/**
 * The env of an owner terminal: the scrubbed server env, with only absolute PATH entries (a relative one such as a literal `~/.dotnet/tools` would resolve inside the worktree,
 * which the agent controls). A script run also loses the ssh agent socket: project code must not sign in as the owner.
 */
export function ownerEnv(script: boolean, base: Record<string, string> = ptyEnv()): Record<string, string> {
  const e: Record<string, string> = { ...base, PATH: absolutePath(base.PATH).join(':') }
  if (script) delete e.SSH_AUTH_SOCK
  return e
}

/** A plain terminal is `<login shell> -l` in the worktree. */
export function shellArgv(env?: Record<string, string | undefined>): { cmd: string; args: string[] } {
  return { cmd: loginShell(env), args: ['-l'] }
}
/** A script run is the package manager's absolute path (resolved outside the worktree by resolvePm) with `run <name>`: no shell, so no profile can put a relative PATH entry back, and the name is an argv entry. */
export const scriptArgv = (pmPath: string, name: string): { cmd: string; args: string[] } => ({ cmd: pmPath, args: ['run', name] })

const everyone = new Set<OwnerShell>()
let exitHook = false
/** The server going away takes its owner terminals with it, on the tmux fallback too (its sessions would outlive the process). */
export const killAllShells = (): void => { for (const p of [...pendingSave.values()]) p.flush(); for (const s of everyone) { try { s.pty?.kill() } catch { /* gone */ } } everyone.clear() }

function sweep(ctx: Ctx, live: (sessionId: string) => boolean): void {
  const m = all(ctx)
  for (const [id, s] of m) {
    if (!live(s.sessionId)) { s.pty?.kill(); m.delete(id); everyone.delete(s); dropFile(ctx, id); continue } // the session was deleted
    if (s.endedAt && Date.now() - s.endedAt > (s.restored ? KEEP_RESTORED_MS : KEEP_ENDED_MS)) { m.delete(id); everyone.delete(s); dropFile(ctx, id) }
  }
}

/** Hooks a pty's output into the terminal record (scrollback, subscribers, save) and its end. */
function wire(ctx: Ctx, sh: OwnerShell, pty: PtyProc, script: boolean): void {
  everyone.add(sh)
  if (!exitHook) { exitHook = true; process.once('exit', killAllShells) }
  pty.stdout.on('data', (d: Buffer | string) => {
    const chunk = String(d)
    for (const f of sh.subs) f(chunk)
    sh.text += chunk
    if (sh.text.length > SHELL_CAP) { const drop = sh.text.length - SHELL_CAP; sh.text = sh.text.slice(drop); sh.base += drop }
    saveShell(ctx, sh)
  })
  pty.on('close', (code) => { if (!script) { const note = '\r\n[terminal] Process exited\r\n'; sh.text += note; for (const f of sh.subs) f(note) } sh.exitCode = code; sh.endedAt = Date.now(); sh.pty = undefined; for (const f of sh.subs) f(''); saveShell(ctx, sh) })
  pty.on('error', () => { sh.endedAt ??= Date.now(); sh.pty = undefined })
}

export interface StartOpts { sessionId: string; cwd: string; /** Run on this paired computer's daemon, in `cwd` there. */ remote?: { machineId: string; label: string; bridge: Bridge }; script?: { pm: string; name: string; /** Absolute path from resolvePm. */ pmPath: string }; cols?: number; rows?: number; exists: (sessionId: string) => boolean }
export function shellStart(ctx: Ctx, o: StartOpts): OwnerShell {
  sweep(ctx, o.exists)
  const m = all(ctx)
  const mine = [...m.values()].filter((s) => s.sessionId === o.sessionId && !s.endedAt)
  if (mine.length >= PER_SESSION) throw new ShellRefused(409, `Close a terminal first (${PER_SESSION} at most per session).`)
  if ([...m.values()].filter((s) => !s.endedAt).length >= TOTAL) throw new ShellRefused(409, 'Too many terminals are open. Close one first.')
  if (o.remote && o.script) throw new ShellRefused(409, 'Project scripts run on the server; open a plain terminal on this computer instead.')
  const { cmd, args } = o.script ? scriptArgv(o.script.pmPath, o.script.name) : shellArgv()
  const cols = o.cols ?? 100, rows = o.rows ?? 28
  const pty = o.remote ? remotePty(o.remote.bridge, { machineId: o.remote.machineId, cwd: o.cwd, cols, rows, authorizedBy: 'approval', env: shimEnv(ctx, true) }) : spawnPtyAny(cmd, args, o.cwd, cols, rows, { ...ownerEnv(!!o.script), ...(o.script ? {} : shimEnv(ctx, false)) }) // 'approval': the owner opened it themselves (owner-only route)
  if (!pty) throw new ShellRefused(503, 'This machine cannot open a terminal (node-pty and tmux are both unavailable).')
  const n = [...m.values()].filter((s) => s.sessionId === o.sessionId && s.kind === (o.script ? 'script' : 'shell')).length + 1
  const sh: OwnerShell = {
    id: `sh${Math.random().toString(16).slice(2, 12)}`, sessionId: o.sessionId, kind: o.script ? 'script' : 'shell',
    title: o.script ? `${o.script.pm} run ${o.script.name}` : `Shell ${n}`, ...(o.remote ? { machine: { id: o.remote.machineId, label: o.remote.label } } : {}), cwd: o.cwd, startedAt: Date.now(), ...(o.script ? { script: o.script.name } : {}), pty, text: '', base: 0, subs: new Set(),
  }
  m.set(sh.id, sh)
  wire(ctx, sh, pty, !!o.script)
  return sh
}

/**
 * The owner opened or focused a terminal restored after a server restart: a fresh login shell in the saved folder, the restored history kept above it. Never at boot, and nothing that ran before runs again:
 * only a plain shell comes back (a script terminal stays ended). `cwd` is the folder the caller vetted (the session's worktree or home).
 */
export function shellRespawn(ctx: Ctx, sh: OwnerShell, o: { cwd: string; remote?: StartOpts['remote']; cols?: number; rows?: number; exists: (sessionId: string) => boolean }): OwnerShell {
  if (sh.kind !== 'shell') throw new ShellRefused(409, 'A script run is not restarted. Run it again from the scripts list.')
  if (!sh.restored || sh.pty) throw new ShellRefused(409, 'That terminal is not waiting to be restarted')
  sweep(ctx, o.exists)
  if ([...all(ctx).values()].filter((s) => s.sessionId === sh.sessionId && !s.endedAt).length >= PER_SESSION) throw new ShellRefused(409, `Close a terminal first (${PER_SESSION} at most per session).`)
  if ([...all(ctx).values()].filter((s) => !s.endedAt).length >= TOTAL) throw new ShellRefused(409, 'Too many terminals are open. Close one first.')
  const { cmd, args } = shellArgv()
  const cols = o.cols ?? 100, rows = o.rows ?? 28
  const pty = o.remote ? remotePty(o.remote.bridge, { machineId: o.remote.machineId, cwd: o.cwd, cols, rows, authorizedBy: 'approval', env: shimEnv(ctx, true) }) : spawnPtyAny(cmd, args, o.cwd, cols, rows, { ...ownerEnv(false), ...shimEnv(ctx, false) })
  if (!pty) throw new ShellRefused(503, 'This machine cannot open a terminal (node-pty and tmux are both unavailable).')
  const note = '\r\n[terminal] Restarted. Nothing from before ran again.\r\n'
  sh.text += note; sh.base += Math.max(0, sh.text.length - SHELL_CAP); sh.text = sh.text.slice(-SHELL_CAP)
  for (const f of sh.subs) f(note)
  sh.restored = false; sh.endedAt = undefined; sh.exitCode = null; sh.cwd = o.cwd; sh.pty = pty
  wire(ctx, sh, pty, false)
  saveShell(ctx, sh)
  return sh
}

export class ShellRefused extends Error { constructor(readonly status: 404 | 409 | 503, message: string) { super(message) } }

export const shellList = (ctx: Ctx, sessionId: string, exists: (id: string) => boolean): OwnerShell[] => (sweep(ctx, exists), [...all(ctx).values()].filter((s) => s.sessionId === sessionId).sort((a, b) => a.startedAt - b.startedAt))
export const shellGet = (ctx: Ctx, sessionId: string, id: string): OwnerShell | undefined => { const s = all(ctx).get(id); return s && s.sessionId === sessionId ? s : undefined }
export const shellsAll = (ctx: Ctx): OwnerShell[] => [...all(ctx).values()]
export const shellPids = (ctx: Ctx): number[] => [...all(ctx).values()].flatMap((s) => (s.pty?.pid && !s.endedAt ? [s.pty.pid] : []))
export const shellById = (ctx: Ctx, id: string): OwnerShell | undefined => all(ctx).get(id)
export const shellLive = (s: OwnerShell): boolean => !!s.pty && !s.endedAt
/** Closing a terminal hangs up its shell and background jobs (SIGHUP), then kills what is left after a second (T3). */
export function hangUp(pty: PtyProc | undefined, graceMs = 1000): void {
  if (!pty) return
  pty.kill('SIGHUP')
  setTimeout(() => { try { pty.kill('SIGKILL') } catch { /* already gone */ } }, graceMs).unref()
}
export function shellKill(ctx: Ctx, sh: OwnerShell): void { hangUp(sh.pty); all(ctx).delete(sh.id); everyone.delete(sh); dropFile(ctx, sh.id) }
/** A deleted session's terminals go with it. */
export function shellKillSession(ctx: Ctx, sessionId: string): void { for (const s of [...all(ctx).values()]) if (s.sessionId === sessionId) shellKill(ctx, s) }
export const shellSnapshot = (sh: OwnerShell): { text: string; next: number } => ({ text: sh.text, next: sh.base + sh.text.length })
/** The scrollback from offset `after` (a poll fallback shaped like term.ts's termRead). */
export function shellRead(sh: OwnerShell, after: number): { text: string; next: number; reset: boolean; source: 'pty' } {
  const end = sh.base + sh.text.length
  if (after < sh.base || after > end) { const text = sh.text.slice(0, 32 * 1024); return { text, next: sh.base + text.length, reset: true, source: 'pty' } }
  const text = sh.text.slice(after - sh.base, after - sh.base + 32 * 1024)
  return { text, next: after + text.length, reset: false, source: 'pty' }
}
