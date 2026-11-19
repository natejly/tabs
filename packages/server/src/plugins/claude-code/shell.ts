import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { ptyEnv, spawnPtyAny, type PtyProc } from './term.js'
import { absolutePath } from './worktreefiles.js'

/**
 * The owner's own terminals in a session worktree (T3's per-thread terminals) and project-script runs.
 * Deliberately NOT in term.ts's TermEntry registry: that one is listed and read by `/api/coding/terminals` for any paired device and is the Computer pane's
 * source, and nothing here may be reachable that way. This module has no tool, hook or event wiring; only the owner-gated routes in viewroutes.ts import it.
 * Every spawn is argv with cwd = the worktree: no shell string is built from any input.
 */
export const SHELL_CAP = 512 * 1024
export const PER_SESSION = 4
export const TOTAL = 12
const KEEP_ENDED_MS = 10 * 60_000

export interface OwnerShell {
  id: string
  sessionId: string
  kind: 'shell' | 'script'
  title: string
  /** The package.json script a `script` terminal runs. */
  script?: string
  startedAt: number
  /** Present while running. */
  pty?: PtyProc
  text: string
  base: number
  exitCode?: number | null
  endedAt?: number
  subs: Set<(chunk: string) => void>
}
const maps = new CtxWeakMap<Map<string, OwnerShell>>()
const all = (ctx: Ctx): Map<string, OwnerShell> => maps.get(ctx) ?? (maps.set(ctx, new Map()), maps.get(ctx)!)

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
export const killAllShells = (): void => { for (const s of everyone) { try { s.pty?.kill() } catch { /* gone */ } } everyone.clear() }

function sweep(ctx: Ctx, live: (sessionId: string) => boolean): void {
  const m = all(ctx)
  for (const [id, s] of m) {
    if (!live(s.sessionId)) { s.pty?.kill(); m.delete(id); everyone.delete(s); continue } // the session was deleted
    if (s.endedAt && Date.now() - s.endedAt > KEEP_ENDED_MS) { m.delete(id); everyone.delete(s) }
  }
}

export interface StartOpts { sessionId: string; cwd: string; script?: { pm: string; name: string; /** Absolute path from resolvePm. */ pmPath: string }; cols?: number; rows?: number; exists: (sessionId: string) => boolean }
export function shellStart(ctx: Ctx, o: StartOpts): OwnerShell {
  sweep(ctx, o.exists)
  const m = all(ctx)
  const mine = [...m.values()].filter((s) => s.sessionId === o.sessionId && !s.endedAt)
  if (mine.length >= PER_SESSION) throw new ShellRefused(409, `Close a terminal first (${PER_SESSION} at most per session).`)
  if ([...m.values()].filter((s) => !s.endedAt).length >= TOTAL) throw new ShellRefused(409, 'Too many terminals are open. Close one first.')
  const { cmd, args } = o.script ? scriptArgv(o.script.pmPath, o.script.name) : shellArgv()
  const pty = spawnPtyAny(cmd, args, o.cwd, o.cols ?? 100, o.rows ?? 28, ownerEnv(!!o.script))
  if (!pty) throw new ShellRefused(503, 'This machine cannot open a terminal (node-pty and tmux are both unavailable).')
  const n = [...m.values()].filter((s) => s.sessionId === o.sessionId && s.kind === (o.script ? 'script' : 'shell')).length + 1
  const sh: OwnerShell = {
    id: `sh${Math.random().toString(16).slice(2, 12)}`, sessionId: o.sessionId, kind: o.script ? 'script' : 'shell',
    title: o.script ? `${o.script.pm} run ${o.script.name}` : `Shell ${n}`, startedAt: Date.now(), ...(o.script ? { script: o.script.name } : {}), pty, text: '', base: 0, subs: new Set(),
  }
  m.set(sh.id, sh)
  everyone.add(sh)
  if (!exitHook) { exitHook = true; process.once('exit', killAllShells) }
  pty.stdout.on('data', (d: Buffer | string) => {
    const chunk = String(d)
    for (const f of sh.subs) f(chunk)
    sh.text += chunk
    if (sh.text.length > SHELL_CAP) { const drop = sh.text.length - SHELL_CAP; sh.text = sh.text.slice(drop); sh.base += drop }
  })
  pty.on('close', (code) => { sh.exitCode = code; sh.endedAt = Date.now(); sh.pty = undefined; for (const f of sh.subs) f('') })
  pty.on('error', () => { sh.endedAt ??= Date.now(); sh.pty = undefined })
  return sh
}

export class ShellRefused extends Error { constructor(readonly status: 404 | 409 | 503, message: string) { super(message) } }

export const shellList = (ctx: Ctx, sessionId: string, exists: (id: string) => boolean): OwnerShell[] => (sweep(ctx, exists), [...all(ctx).values()].filter((s) => s.sessionId === sessionId).sort((a, b) => a.startedAt - b.startedAt))
export const shellGet = (ctx: Ctx, sessionId: string, id: string): OwnerShell | undefined => { const s = all(ctx).get(id); return s && s.sessionId === sessionId ? s : undefined }
export const shellLive = (s: OwnerShell): boolean => !!s.pty && !s.endedAt
export function shellKill(ctx: Ctx, sh: OwnerShell): void { sh.pty?.kill(); all(ctx).delete(sh.id); everyone.delete(sh) }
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
