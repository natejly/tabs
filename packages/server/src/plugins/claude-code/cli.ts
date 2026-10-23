import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface CliDeps { shell: () => string | undefined; home: string; ok: (p: string) => boolean }
const defaults: CliDeps = {
  // packaged GUI apps get a minimal PATH, so ask the user's login shell
  shell: () => { try { return execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'command -v claude'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop() || undefined } catch { return undefined } },
  home: os.homedir(),
  ok: (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } },
}
let cached: string | undefined
export const resetCliCache = (): void => void (cached = undefined)

/** Absolute path of an executable Claude CLI, or undefined (the SDK then uses its bundled binary). Throws when the settings override is set but not executable. */
export function resolveClaudeCli(override?: string, deps: Partial<CliDeps> = {}): string | undefined {
  const d = { ...defaults, ...deps }
  const o = override?.trim()
  if (o) {
    if (!path.isAbsolute(o) || !d.ok(o)) throw new Error(`Claude Code CLI not found at ${o}. Fix the CLI path in Settings → Claude Code, or clear it.`)
    return o
  }
  if (cached && d.ok(cached)) return cached
  const found = [d.shell(), path.join(d.home, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', path.join(d.home, '.claude/local/claude')].find((p) => p && path.isAbsolute(p) && d.ok(p))
  return (cached = found)
}
