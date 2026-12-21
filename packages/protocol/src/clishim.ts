// The `tabs` command's launcher script: where it lives, whether it is on PATH, and the shell startup line that puts it there.
// Shared by the CLI (`tabs install`) and the desktop app (Settings > About > tabs command), so there is one place that decides.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'

export const SHIM_MARK = '# tabs-cli-shim (managed by Tabs)'
const PATH_MARK = '# added by Tabs: the tabs command'
export const shimDir = (home: string): string => join(home, '.local', 'bin')
export const shimPath = (home: string): string => join(shimDir(home), 'tabs')

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
/** A POSIX launcher: `env` sets what the runtime needs (ELECTRON_RUN_AS_NODE for the app's own binary), then the command line. */
export function shimScript(argv: readonly string[], env: Record<string, string> = {}): string {
  const sets = Object.entries(env).map(([k, v]) => `${k}=${q(v)}`)
  return `#!/bin/sh\n${SHIM_MARK}\nexec ${sets.length ? `env ${sets.join(' ')} ` : ''}${argv.map(q).join(' ')} "$@"\n`
}

export interface ShimStatus {
  /** A launcher of ours is at `path`. */ installed: boolean
  /** Its content is what this app would write now (false after the app moved). */ current: boolean
  path: string
  /** `shimDir` is on PATH. */ onPath: boolean
  /** Another `tabs` that PATH finds first, if any. */ shadowedBy?: string
  /** A file at `path` that is not ours: install refuses to replace it. */ foreign?: boolean
}

const exe = (p: string): boolean => { try { return lstatSync(p).isFile() || lstatSync(p).isSymbolicLink() } catch { return false } }

export function shimStatus(home: string, want: string, pathEnv: string | undefined): ShimStatus {
  const path = shimPath(home), dirs = (pathEnv ?? '').split(delimiter).filter(Boolean).map((d) => resolve(d))
  const mine = readOurs(path)
  const first = dirs.map((d) => join(d, 'tabs')).find(exe)
  const onPath = dirs.includes(resolve(shimDir(home)))
  const foreign = existsSync(path) && mine === undefined
  return { installed: mine !== undefined, current: mine === want, path, onPath, ...(first && first !== path ? { shadowedBy: first } : {}), ...(foreign ? { foreign } : {}) }
}

/** The file's text when it is one of ours, else undefined. */
function readOurs(path: string): string | undefined {
  try { const t = readFileSync(path, 'utf8'); return t.includes(SHIM_MARK) ? t : undefined } catch { return undefined }
}

export function installShim(home: string, script: string): { ok: true; path: string } | { ok: false; error: string } {
  const path = shimPath(home)
  if (existsSync(path) && readOurs(path) === undefined) return { ok: false, error: `${path} exists and is not Tabs's. Move it away first.` }
  mkdirSync(shimDir(home), { recursive: true })
  writeFileSync(path, script)
  chmodSync(path, 0o755)
  return { ok: true, path }
}

export function uninstallShim(home: string): { ok: boolean; path: string } {
  const path = shimPath(home)
  if (readOurs(path) === undefined) return { ok: false, path }
  rmSync(path)
  return { ok: true, path }
}

/** The shell startup file for `shell` ($SHELL) and the line that adds the folder to PATH. Windows has no such file here. */
export function pathLine(home: string, shell: string | undefined, platform: NodeJS.Platform): { file: string; line: string } | undefined {
  if (platform === 'win32') return undefined
  const dir = shimDir(home)
  if (/fish$/.test(shell ?? '')) return { file: join(home, '.config', 'fish', 'config.fish'), line: `fish_add_path ${q(dir)}` }
  const file = /zsh$/.test(shell ?? '') ? join(home, '.zshrc') : /bash$/.test(shell ?? '') ? join(home, platform === 'darwin' ? '.bash_profile' : '.bashrc') : join(home, '.profile')
  return { file, line: `export PATH="${dir}:$PATH"` }
}

/** Appends the PATH line once (a second call changes nothing). */
export function addToPath(home: string, shell: string | undefined, platform: NodeJS.Platform): { ok: true; file: string; changed: boolean } | { ok: false; error: string } {
  const p = pathLine(home, shell, platform)
  if (!p) return { ok: false, error: 'Add the folder to your user PATH by hand on this system.' }
  let cur = ''
  try { cur = readFileSync(p.file, 'utf8') } catch { /* new file */ }
  if (cur.includes(PATH_MARK)) return { ok: true, file: p.file, changed: false }
  mkdirSync(join(p.file, '..'), { recursive: true })
  appendFileSync(p.file, `${cur && !cur.endsWith('\n') ? '\n' : ''}\n${PATH_MARK}\n${p.line}\n`)
  return { ok: true, file: p.file, changed: true }
}
