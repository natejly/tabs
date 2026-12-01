import { execFile, execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'

const START = '__BH_PATH__'
const END = '__BH_END__'
const SYSTEM = new Set(['/usr/bin', '/bin', '/usr/sbin', '/sbin'])
// Shell-agnostic: `echo` and env work in zsh, bash and fish (fish prints PATH colon-joined in env output).
const PROBE = `echo ${START}; /usr/bin/env; echo ${END}`
const probeOpts = { timeout: 3000, encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'ignore'] as ('ignore' | 'pipe')[], killSignal: 'SIGKILL' as const }

/** The PATH= line between the markers; rc-file noise before or after is ignored. */
export function parseLoginPath(out: string): string | undefined {
  const a = out.indexOf(START)
  const b = out.indexOf(END, a + START.length)
  if (a < 0 || b < 0) return undefined
  return /^PATH=(.+)$/m.exec(out.slice(a + START.length, b))?.[1].trim() || undefined
}

/** Only the launchd system dirs: the app was started from Finder, not a terminal. */
export const isBarePath = (p: string | undefined): boolean => (p ?? '').split(':').filter(Boolean).every((d) => SYSTEM.has(d))

/** Login dirs first, then the current PATH, then common tool dirs (the fallback when the shell gave nothing); deduped. */
export function mergePath(login: string | undefined, current = '', home = homedir()): string {
  const common = [`${home}/.local/bin`, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin']
  const dirs = [...(login?.split(':') ?? []), ...current.split(':'), ...(login ? [] : common)]
  return [...new Set(dirs.filter(Boolean))].join(':')
}

type Opts = {
  /** `<dataRoot>/login-path.json`: lets later launches skip the blocking probe. */
  cacheFile?: string
  run?: (shell: string) => string
  refresh?: (shell: string, done: (login: string | undefined) => void) => void
}

const runSync = (shell: string) => execFileSync(shell, ['-ilc', PROBE], probeOpts)
const refreshAsync: NonNullable<Opts['refresh']> = (shell, done) => {
  execFile(shell, ['-ilc', PROBE], probeOpts, (err, out) => done(err ? undefined : parseLoginPath(String(out))))
}

/** A GUI-launched app (Finder, launchd) inherits `/usr/bin:/bin:...`, so Homebrew, nvm and ~/.local/bin tools look missing. Merge the login shell's PATH into `env` so every child inherits it. A terminal launch already has a full PATH and skips this. A cached result applies instantly and is refreshed in the background; with no cache the probe blocks once (3s cap). Never throws. */
export function resolveLoginPath(env: NodeJS.ProcessEnv = process.env, o: Opts = {}): void {
  if (process.platform === 'win32' || !isBarePath(env.PATH)) return
  const shell = env.SHELL || '/bin/bash'
  const home = env.HOME || homedir()
  const save = (p: string) => { try { if (o.cacheFile) writeFileSync(o.cacheFile, JSON.stringify({ path: p })) } catch { /* cache is best-effort */ } }
  let cached: string | undefined
  try { if (o.cacheFile) cached = JSON.parse(readFileSync(o.cacheFile, 'utf8')).path } catch { /* no cache yet */ }
  if (cached) {
    env.PATH = mergePath(cached, env.PATH, home)
    ;(o.refresh ?? refreshAsync)(shell, (p) => { if (p) { save(p); env.PATH = mergePath(p, env.PATH, home) } })
    return
  }
  let login: string | undefined
  try { login = parseLoginPath((o.run ?? runSync)(shell)) } catch { /* timeout or no shell: fall back to common dirs */ }
  if (login) save(login)
  env.PATH = mergePath(login, env.PATH, home)
}
