import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { offline } from '../../offline.js'
import { childEnv } from '../claude-code/term.js'

/**
 * Test seams, unset in production. BOATHOUSE_OPENCODE_BIN pins the binary. BOATHOUSE_OPENCODE_HOME gives the CLI its own HOME and XDG dirs
 * (config, data, state, cache) so a test never reads or writes the owner's OpenCode config, auth or sessions, and turns the catalog fetch off.
 */
export const NOT_INSTALLED = 'OpenCode is not installed. Install it with `brew install sst/tap/opencode` (or see opencode.ai), then run `opencode auth login` in Terminal.'
export const SIGN_IN_HINT = 'Run `opencode auth login` in Terminal.'
export const SIGNED_OUT = `OpenCode isn't signed in to a provider. ${SIGN_IN_HINT}`
export const TEST_BIN = 'BOATHOUSE_OPENCODE_BIN'
export const TEST_HOME = 'BOATHOUSE_OPENCODE_HOME'

const ok = (p: string): boolean => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } }
/** A sealed server (BOATHOUSE_FAKE_PROVIDER) never finds the owner's CLI; only a test that names its own binary and home gets one. */
const sealed = (): boolean => offline() && !process.env[TEST_HOME]

/** The OpenCode binary: the test seam, the settings override, then the usual install spots (a packaged app has a minimal PATH, so the login shell is asked last). Undefined = not installed. */
export function resolveOpenCode(override?: string): string | undefined {
  const t = process.env[TEST_BIN]
  if (t) return ok(t) ? t : undefined
  if (sealed()) return undefined
  const o = override?.trim()
  if (o) return path.isAbsolute(o) && ok(o) ? o : undefined
  const home = os.homedir()
  const known = ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode', path.join(home, '.opencode/bin/opencode'), path.join(home, '.local/bin/opencode')].find(ok)
  if (known) return known
  try {
    const p = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'command -v opencode'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], killSignal: 'SIGKILL' }).trim().split('\n').pop()
    return p && path.isAbsolute(p) && ok(p) ? p : undefined
  } catch { return undefined }
}

/**
 * The server's environment: the session's scrubbed env (no Boathouse credentials, and none of the owner's provider keys: OpenCode signs in with its own `opencode auth login`),
 * the repo's own opencode.json ignored (its permission rules, plugins and MCP servers are the repo's, not the owner's), no auto-update and no file watcher.
 */
export function serverEnv(base: Record<string, string | undefined>, password: string): Record<string, string> {
  const e: Record<string, string | undefined> = { ...childEnv(base), OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_FILEWATCHER: '1', OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_SERVER_PASSWORD: password }
  const h = process.env[TEST_HOME]
  if (h) {
    const d = (n: string): string => (fs.mkdirSync(path.join(h, n), { recursive: true }), path.join(h, n))
    Object.assign(e, { HOME: d('home'), XDG_CONFIG_HOME: d('config'), XDG_DATA_HOME: d('data'), XDG_STATE_HOME: d('state'), XDG_CACHE_HOME: d('cache'), OPENCODE_DISABLE_MODELS_FETCH: '1' })
  }
  return Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
}

/** Read-only: `opencode --version`. SIGKILL on the deadline, since a hung CLI ignores SIGTERM. */
export function openCodeVersion(bin: string, env: Record<string, string | undefined> = process.env): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(bin, ['--version'], { timeout: 5000, killSignal: 'SIGKILL', env: serverEnv(env, 'x') as NodeJS.ProcessEnv, maxBuffer: 64 * 1024 }, (err, out) => resolve(err ? undefined : /\d+\.\d+\.\d+/.exec(String(out))?.[0]))
  })
}

export interface Server { url: string; password: string; pid: number; proc: ChildProcess; /** Resolves when the process has exited. */ exited: Promise<number | null>; kill(): void }
const live = new Set<Server>()
process.on('exit', () => { for (const s of live) killGroup(s.pid) })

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
 * SIGKILL the server's process group, then the group of every process it started: OpenCode runs each shell command in a process group of its own,
 * so the server's group alone leaves an approved command running after Stop.
 */
// ponytail: a command that setsid()s and is reparented before this walk escapes; a cgroup/launchd job would catch it.
export function killGroup(pid: number): void {
  const groups = descendantGroups(pid)
  try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ } }
  for (const g of groups) try { process.kill(-g, 'SIGKILL') } catch { /* already gone */ }
}

/** `opencode serve` on a free loopback port with a one-off password. The password is ours, never printed or stored: it lives in this process and the child's env. */
export function startServer(bin: string, cwd: string, env: Record<string, string | undefined>, o: { onStderr?: (d: string) => void; startupMs?: number } = {}): Promise<Server> {
  const password = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, ['serve', '--port', '0', '--hostname', '127.0.0.1'], { cwd, env: serverEnv(env, password), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    if (!proc.pid) return reject(new Error('OpenCode did not start'))
    const pid = proc.pid
    let buf = ''
    let up = false
    const exited = new Promise<number | null>((r) => proc.once('exit', (code) => r(code)))
    const server: Server = { url: '', password, pid, proc, exited, kill: () => killGroup(pid) }
    live.add(server)
    void exited.then(() => live.delete(server))
    const timer = setTimeout(() => { if (!up) { server.kill(); reject(new Error(`OpenCode did not start within ${Math.round((o.startupMs ?? 20_000) / 1000)}s${buf.trim() ? `: ${buf.trim().slice(-300)}` : ''}`)) } }, o.startupMs ?? 20_000)
    timer.unref()
    proc.stdout!.on('data', (b: Buffer) => {
      if (up) return
      buf += b.toString()
      const m = /server listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(buf)
      if (m) { up = true; clearTimeout(timer); server.url = m[1]!; resolve(server) }
    })
    proc.stderr!.on('data', (b: Buffer) => { buf = (buf + b.toString()).slice(-2000); o.onStderr?.(b.toString()) })
    proc.once('error', (e) => { clearTimeout(timer); reject(e) })
    void exited.then((code) => { if (!up) { clearTimeout(timer); reject(new Error(`OpenCode exited with status ${code}${buf.trim() ? `: ${buf.trim().slice(-300)}` : ''}`)) } })
  })
}
