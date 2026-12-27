import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { RemoteProcess } from '../../bridge-spawn.js'
import { machineLabel, remoteExec, shq } from './machines.js'
import { remote } from './remotespawn.js'
import { originOf, sessions, type Rec } from './store.js'
import type { CodeEngine } from './engines.js'

/**
 * Codex and Cursor on another paired computer. Claude Code runs there through the SDK's spawn hook (remotespawn.ts); these two speak their own protocol, so the engine's
 * query() starts the CLI itself with `startRemoteEngine`: the daemon runs the computer's own binary, under that computer's own sign-in and HOME. Nothing of the server's
 * (its HOME, CODEX_HOME, keys, PATH) is sent. The process lives and dies with the link: a restarted server stops it (runner.settleCutOff) and Resume starts a new one.
 */

/** Longest the link may stay down before a started process is given up (it dies on the daemon's side with the link: there is nothing to re-attach to). */
const LINK_GRACE_MS = 30_000
/** Everything of the server's, or secret by name, never goes: the other computer has its own. */
const NEVER = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|PWD|OLDPWD|XDG_.*|CODEX_HOME|CODEX_API_KEY|OPENAI_.*|CURSOR_.*|TABS_.*|BOATHOUSE_.*|BH_.*)$/i
const SECRETISH = /(KEY|TOKEN|SECRET)/i
const NAME = /^[a-z][a-z-]{0,30}$/
const SESSION_ID = /^[A-Za-z0-9_-]+$/

/** Probe script: the usual install dirs, then the login PATH. `name` is a fixed binary name (an engine's `remoteBin`), never user input. */
export function probeScript(name: string): string {
  if (!NAME.test(name)) throw new Error('Not a binary name')
  return `h=$(printf %s "$HOME"); for d in "$h/.local/bin" /opt/homebrew/bin /usr/local/bin; do [ -x "$d/${name}" ] && printf %s "$d/${name}" && exit 0; done; command -v ${name}`
}

/** The engine's binary on that computer, or undefined when it is not there. Throws (an HttpError, in plain words) when the computer cannot be asked. */
export async function remoteBinPath(ctx: Ctx, machineId: string, bin: string): Promise<string | undefined> {
  const r = await remoteExec(ctx, machineId, probeScript(bin))
  const p = r.stdout.trim().split('\n').pop()?.trim() ?? ''
  return r.exitCode === 0 && p.startsWith('/') ? p : undefined
}

/** The binary's bare name for an engine that runs on another computer; undefined for one that does not. */
export const remoteBinOf = (e: CodeEngine | undefined): string | undefined => (e?.runsRemote && e.remoteBin && NAME.test(e.remoteBin) ? e.remoteBin : undefined)

/** The sentence for an engine whose binary is not on that computer. */
export const missingOn = (e: CodeEngine, ctx: Ctx, machineId: string): string => (e.remoteMissing ?? ((m: string) => `${e.id} is not installed on ${m}.`))(machineLabel(ctx, machineId))

/**
 * That computer's HOME and, for `tmpFor` (a session id), a private 0700 scratch folder under it. Made there, never on this server. Codex's `:tmpdir` is this folder.
 */
export async function remoteDirs(ctx: Ctx, machineId: string, tmpFor?: string): Promise<{ home: string; tmp?: string }> {
  if (tmpFor !== undefined && !SESSION_ID.test(tmpFor)) throw new HttpError(400, 'Not a session id')
  const script = tmpFor === undefined
    ? 'printf %s "$HOME"'
    : `h=$(printf %s "$HOME"); [ -n "$h" ] || exit 1; t="$h/.cache/tabs-codex/${tmpFor}"; rm -rf "$t"; mkdir -p -m 700 "$t" && printf '%s\\n%s\\n' "$h" "$t"`
  const r = await remoteExec(ctx, machineId, script)
  const [home, tmp] = r.stdout.split('\n').map((l) => l.trim())
  if (r.exitCode !== 0 || !home?.startsWith('/') || (tmpFor !== undefined && !tmp?.startsWith('/'))) throw new HttpError(409, `Tabs could not set up a folder on ${machineLabel(ctx, machineId)} to run in. Check that its home folder is writable.`)
  return { home, ...(tmpFor !== undefined ? { tmp } : {}) }
}

/** Best effort: take the session's scratch folder away on that computer. */
export function dropRemoteTmp(ctx: Ctx, machineId: string, tmp: string): void {
  if (!tmp.includes('/.cache/tabs-codex/')) return
  void remoteExec(ctx, machineId, `rm -rf ${shq(tmp)}`).catch(() => undefined)
}

/**
 * The environment for the CLI there: the engine's own scrub (`engineEnv`: codexEnv / cursorEnv) of a minimal base, then everything that names this server or holds a secret
 * removed, then that computer's HOME (and TMPDIR) set. PATH is the daemon's own on that computer: ours would hide its Homebrew and shell tools.
 */
export function remoteEnv(engineEnv: (base: Record<string, string | undefined>) => Record<string, string>, dirs: { home: string; tmp?: string }): Record<string, string> {
  const e = Object.fromEntries(Object.entries(engineEnv({ PATH: process.env.PATH })).filter(([k]) => !NEVER.test(k) && !SECRETISH.test(k)))
  return { ...e, HOME: dirs.home, ...(dirs.tmp ? { TMPDIR: dirs.tmp } : {}) }
}

/** The process, as the engines read it. `kill` stops it on that computer (never a signal to a pid on this one). */
export interface RemoteEngineProc {
  pid: number | undefined
  rid: string
  write(line: string): void
  /** Whole stdout lines. Lines that arrive before the first listener are held for it. */
  onLine(f: (l: string) => void): void
  /** Raw stdout text, for a reader that does its own framing. Chunks that arrive before the first listener are held for it. */
  onData(f: (s: string) => void): void
  onStderr(f: (s: string) => void): void
  exited: Promise<number | null>
  kill(): void
}

export interface StartRemote {
  command: string
  args: string[]
  cwd: string
  env: Record<string, string>
  /** The CLI reads no stdin (a print-mode run): it is closed at once. */
  closeStdin?: boolean
  onStderr?: (s: string) => void
}

/**
 * Start the CLI on the session's computer. `rec.remoteRun` is set at once (and kept in the store), so a server that restarts can stop what it left running there;
 * it is cleared when the process ends.
 */
export async function startRemoteEngine(ctx: Ctx, rec: Rec, o: StartRemote): Promise<RemoteEngineProc> {
  const machineId = rec.machineId
  if (!machineId) throw new Error('This session has no computer to run on.')
  const errs: ((s: string) => void)[] = o.onStderr ? [o.onStderr] : []
  const p: RemoteProcess = remote.spawn(ctx.bridge, { machineId, command: o.command, lookup: true, replay: false, args: o.args, cwd: o.cwd, env: o.env, authorizedBy: originOf(rec) === 'user' ? 'approval' : 'standing', maxOfflineMs: LINK_GRACE_MS, onStderr: (t) => { for (const f of errs) f(t) } })
  rec.remoteRun = { rid: p.rid, machineId, off: 0 }
  sessions(ctx).put(rec)
  const forget = (): void => { if (rec.remoteRun?.rid === p.rid) { delete rec.remoteRun; sessions(ctx).put(rec) } }
  const exited = new Promise<number | null>((r) => { p.once('exit', (c: number | null) => r(c)); p.once('error', () => r(null)) })
  void exited.then(forget)
  // The first reader picks the framing: whole lines (JSON-RPC) or raw text (a reader with its own framing). Output before that is held.
  const lines: ((l: string) => void)[] = [], datas: ((s: string) => void)[] = []
  const held: string[] = []
  let mode: 'lines' | 'data' | undefined
  let buf = ''
  const feed = (t: string): void => {
    if (mode === 'data') { for (const f of datas) f(t); return }
    buf += t
    for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) for (const f of lines) f(line) }
  }
  p.stdout.on('data', (b: Buffer | string) => { if (mode) feed(b.toString()); else held.push(b.toString()) })
  p.stdin.on('error', () => undefined) // a dead process: `exited` reports it
  if (o.closeStdin) p.stdin.end()
  let pid: number | undefined
  try { pid = (await p.ready).pid } catch (e) { forget(); try { p.kill('SIGKILL') } catch { /* gone */ } throw e }
  return {
    get pid() { return pid }, rid: p.rid, exited,
    write: (l) => void p.stdin.write(l + '\n'),
    onLine: (f) => { lines.push(f); if (!mode) { mode = 'lines'; for (const t of held.splice(0)) feed(t) } },
    onData: (f) => { datas.push(f); if (!mode) { mode = 'data'; for (const t of held.splice(0)) feed(t) } },
    onStderr: (f) => void errs.push(f),
    kill: () => { try { p.kill('SIGKILL') } catch { /* gone */ } },
  }
}
