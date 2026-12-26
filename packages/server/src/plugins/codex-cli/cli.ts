import { deprioritize } from '@boathouse/protocol/priority'
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import path from 'node:path'
import { offline } from '../../offline.js'
import { childEnv } from '../claude-code/term.js'
/** Process groups of every descendant of `pid`, read before anything dies (orphans are reparented to 1 and lost to the walk). Sync: also runs from `process.on('exit')`. */
function descendantGroups(pid: number): number[] {
  let rows: number[][]
  try { rows = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid='], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)) } catch { return [] }
  const kids = new Set([pid]), groups = new Set<number>()
  for (let grew = true; grew;) {
    grew = false
    for (const [p, pp, g] of rows) if (!kids.has(p!) && kids.has(pp!)) { kids.add(p!); groups.add(g!); grew = true }
  }
  groups.delete(pid)
  return [...groups].filter((g) => g > 1)
}

/**
 * SIGKILL the server's process group, then the group of every process it started: Codex runs each shell command in a process group of its own,
 * so the server's group alone leaves an approved command running after Stop.
 */
// ponytail: a command that setsid()s and is reparented before this walk escapes; a cgroup/launchd job would catch it.
export function killGroup(pid: number): void {
  const groups = descendantGroups(pid)
  try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ } }
  for (const g of groups) try { process.kill(-g, 'SIGKILL') } catch { /* already gone */ }
}


/**
 * Test seams, unset in production. BOATHOUSE_CODEX_BIN pins the binary. BOATHOUSE_CODEX_HOME gives the CLI its own HOME and CODEX_HOME, so a test never reads or writes
 * the owner's ~/.codex (config, sign-in, sessions).
 */
export const NOT_INSTALLED = 'Codex is not installed. Install it with `brew install codex` (or `npm i -g @openai/codex`), then run `codex login` in Terminal.'
/** The same, for a paired computer: the CLI and its sign-in are that computer's own. */
export const notInstalledOn = (machine: string): string => `Codex is not installed on ${machine}. Install it there with \`brew install codex\` (or \`npm i -g @openai/codex\`), then run \`codex login\` in Terminal on ${machine}.`
export const SIGN_IN_HINT = 'Run `codex login` in Terminal.'
export const SIGNED_OUT = `Codex isn't signed in. ${SIGN_IN_HINT}`
export const TEST_BIN = 'BOATHOUSE_CODEX_BIN'
export const TEST_HOME = 'BOATHOUSE_CODEX_HOME'

const ok = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }
/** A sealed server (BOATHOUSE_FAKE_PROVIDER) never finds the owner's CLI; only a test that names its own binary and home gets one. */
const sealed = (): boolean => offline() && !process.env[TEST_HOME]

/** The Codex binary: the test seam, the settings override, then the usual install spots (a packaged app has a minimal PATH, so the login shell is asked last). Undefined = not installed. */
export function resolveCodex(override?: string): string | undefined {
  const t = process.env[TEST_BIN]
  if (t) return ok(t) ? t : undefined
  if (sealed()) return undefined
  const o = override?.trim()
  if (o) return path.isAbsolute(o) && ok(o) ? o : undefined
  const home = os.homedir()
  const known = ['/opt/homebrew/bin/codex', '/usr/local/bin/codex', path.join(home, '.local/bin/codex'), path.join(home, '.npm-global/bin/codex')].find(ok)
  if (known) return known
  return viaShell()
}

// The login-shell lookup blocks the event loop (~150 ms), and the start box asks on every refresh: remember the answer. A miss is retried after a few minutes (or at once via forgetCodexLookup).
const SHELL_MEMO_MS = 5 * 60_000
let shellMemo: { at: number; p?: string } | undefined
export const forgetCodexLookup = (): void => void (shellMemo = undefined)
function viaShell(): string | undefined {
  if (shellMemo && Date.now() - shellMemo.at < SHELL_MEMO_MS && (!shellMemo.p || ok(shellMemo.p))) return shellMemo.p
  let p: string | undefined
  try {
    const out = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'command -v codex'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], killSignal: 'SIGKILL' }).trim().split('\n').pop()
    p = out && path.isAbsolute(out) && ok(out) ? out : undefined
  } catch { p = undefined }
  shellMemo = { at: Date.now(), p }
  return p
}

/** Cheap, sync: which binary would run and when it last changed. A different value means Codex was installed, removed or updated. */
export function codexFingerprint(): string {
  const p = resolveCodex()
  if (!p) return 'none'
  try { return `${p}:${fs.statSync(p).mtimeMs}` } catch { return p }
}

/**
 * The server's environment: the session's scrubbed env, minus every OpenAI key (Codex signs in with its own `codex login`; Boathouse's own provider keys never reach it).
 * Under the test seam HOME and CODEX_HOME are a temp dir.
 */
export function codexEnv(base: Record<string, string | undefined>): Record<string, string> {
  const e: Record<string, string | undefined> = childEnv(base)
  for (const k of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_ORG_ID', 'OPENAI_PROJECT_ID']) delete e[k]
  const h = process.env[TEST_HOME]
  if (h) {
    const d = (n: string): string => (fs.mkdirSync(path.join(h, n), { recursive: true }), path.join(h, n))
    Object.assign(e, { HOME: d('home'), CODEX_HOME: d('codex'), XDG_CONFIG_HOME: d('config'), XDG_DATA_HOME: d('data'), XDG_STATE_HOME: d('state'), XDG_CACHE_HOME: d('cache') })
  }
  return Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
}

/** Read-only: `codex --version` ("codex-cli 0.164.0"). SIGKILL on the deadline, since a hung CLI ignores SIGTERM. */
export function codexVersion(bin: string, env: Record<string, string | undefined> = process.env): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(bin, ['--version'], { timeout: 5000, killSignal: 'SIGKILL', env: codexEnv(env) as NodeJS.ProcessEnv, maxBuffer: 64 * 1024 }, (err, out) => resolve(err ? undefined : /\d+\.\d+\.\d+/.exec(String(out))?.[0]))
  })
}

/** Codex 0.172 feature switches (computer_use is separate from plugins: checked live) (`--disable`): the plugin-provided tools (computer use among them), the connector apps and hook scripts of the owner's setup. */
export const ISOLATE = ['--disable', 'plugins', '--disable', 'apps', '--disable', 'hooks', '--disable', 'computer_use']
/** The app-server command line, here and on another computer. */
export const appServerArgs = (isolate?: boolean, extra: string[] = []): string[] => [...(isolate ? ISOLATE : []), 'app-server', '-c', 'analytics.enabled=false', '-c', 'check_for_update_on_startup=false', ...extra]

export interface Server { pid: number; proc: ChildProcess; /** Resolves when the process has exited. */ exited: Promise<number | null>; kill(): void; write(line: string): void; onLine(f: (l: string) => void): void }
const live = new Set<Server>()
process.on('exit', () => { for (const s of live) killGroup(s.pid) })

/**
 * `codex app-server` on stdio (newline-delimited JSON-RPC), in its own process group. Analytics and the update check are off; the repo's and the owner's approval and sandbox
 * settings are overridden per thread (query.ts), never by a flag here. There is no `--dangerously-bypass-approvals-and-sandbox` anywhere.
 */
export function startServer(bin: string, cwd: string, env: Record<string, string | undefined>, o: { /** The owner's variables from Settings (enginelaunch.ts). */ env?: Record<string, string>; onStderr?: (d: string) => void; isolate?: boolean; /** More `-c key=value` flags (hidden skills). */ args?: string[]; tmpdir?: string; /** An engine account's folder: the CLI's own config and sign-in home for this server. Set last, so nothing else (the test seam included) can replace it. */ home?: string } = {}): Server {
  // isolate: none of the owner's Codex plugins, apps (connectors) or hooks load. Their MCP servers are switched off per thread (query.ts), by name.
  const e = codexEnv(env)
  if (o.tmpdir) e.TMPDIR = o.tmpdir
  if (o.env) Object.assign(e, o.env) // the owner's own variables (an API key, an endpoint) pass the scrub; the account folder below still wins
  if (o.home) e.CODEX_HOME = o.home
  const proc = spawn(bin, appServerArgs(o.isolate, o.args), { cwd, env: e, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  proc.on('error', (e) => o.onStderr?.(`Codex: ${e.message}\n`)) // a spawn failure (missing binary or folder, out of file handles) is an `error` event, not a throw: unhandled, it takes the whole server down
  const pid = proc.pid
  if (!pid) throw new Error(`Codex could not be started. Check that ${bin} runs and that the folder ${cwd} exists.`)
  deprioritize(pid)
  const exited = new Promise<number | null>((r) => proc.once('exit', (code) => r(code)))
  const listeners: ((l: string) => void)[] = []
  let buf = ''
  const dec = new StringDecoder('utf8'), decErr = new StringDecoder('utf8') // a character split across two chunks stays whole
  proc.stdout!.on('data', (b: Buffer) => {
    buf += dec.write(b)
    for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) for (const f of listeners) f(line) }
  })
  proc.stderr!.on('data', (b: Buffer) => o.onStderr?.(decErr.write(b)))
  proc.stdin!.on('error', () => undefined) // a dead server: the exit handler reports it
  const server: Server = { pid, proc, exited, kill: () => killGroup(pid), write: (l) => void proc.stdin!.write(l + '\n'), onLine: (f) => void listeners.push(f) }
  live.add(server)
  void exited.then(() => live.delete(server))
  return server
}
