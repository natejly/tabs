import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'

const START = '__BH_PATH__'
const END = '__BH_END__'

/** The PATH between the markers; rc-file noise before or after is ignored. */
export function parseLoginPath(out: string): string | undefined {
  const a = out.indexOf(START)
  const b = out.indexOf(END, a + START.length)
  return a < 0 || b < 0 ? undefined : out.slice(a + START.length, b).trim() || undefined
}

/** Login dirs first, then the current PATH, then common tool dirs (the fallback when the shell gave nothing); deduped. */
export function mergePath(login: string | undefined, current = '', home = homedir()): string {
  const common = [`${home}/.local/bin`, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin']
  const dirs = [...(login?.split(':') ?? []), ...current.split(':'), ...(login ? [] : common)]
  return [...new Set(dirs.filter(Boolean))].join(':')
}

const ask = (shell: string, args: string[]): string =>
  execFileSync(shell, args, { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], killSignal: 'SIGKILL' })

/** A GUI-launched app (Finder, launchd) inherits `/usr/bin:/bin:...`, so Homebrew, nvm and ~/.local/bin tools look missing. Ask the login shell once at startup and merge its PATH into `env` so every child inherits it. Never throws. */
export function resolveLoginPath(env: NodeJS.ProcessEnv = process.env, run: (shell: string, args: string[]) => string = ask): void {
  if (process.platform === 'win32') return
  let login: string | undefined
  try { login = parseLoginPath(run(env.SHELL || '/bin/bash', ['-ilc', `printf '%s' "${START}\${PATH}${END}"`])) } catch { /* timeout or no shell: fall back to common dirs */ }
  env.PATH = mergePath(login, env.PATH, env.HOME || homedir())
}
