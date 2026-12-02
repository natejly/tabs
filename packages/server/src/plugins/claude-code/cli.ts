import { SETTINGS_PATHS } from '@boathouse/protocol'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import { offline } from '../../offline.js'

export interface CliDeps { shell: () => string | undefined; bundled: () => string | undefined; home: string; ok: (p: string) => boolean
  /** Try the owner's installed CLI before the SDK's bundled binary (the one whose login `claude auth status` reports). */
  preferInstalled?: boolean }
// The SDK's native binary lives in an optional platform package: beside the SDK itself (pnpm dev) or beside the server bundle (packaged app).
function bundledBinary(): string | undefined {
  const sub = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === 'win32' ? '.exe' : ''}`
  const roots = [() => createRequire(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')), () => createRequire(import.meta.url)]
  for (const r of roots) { try { const p = r().resolve(sub); if (defaults.ok(p)) return p } catch { /* try next */ } }
  return undefined
}
const defaults: CliDeps = {
  // packaged GUI apps get a minimal PATH, so ask the user's login shell
  shell: () => { if (offline()) return undefined; try { return execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'command -v claude'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop() || undefined } catch { return undefined } },
  bundled: bundledBinary,
  home: os.homedir(),
  ok: (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } },
}
let cached: string | undefined
export const resetCliCache = (): void => void (cached = undefined)

/** Absolute path of the Claude binary to run: settings override, else the SDK's bundled native binary, else an installed CLI; undefined lets the SDK decide. Throws when the settings override is set but not executable. */
export function resolveClaudeCli(override?: string, deps: Partial<CliDeps> = {}): string | undefined {
  const d = { ...defaults, ...deps }
  const o = override?.trim()
  if (o) {
    if (!path.isAbsolute(o) || !d.ok(o)) throw new Error(`Claude Code CLI not found at ${o}. Fix the CLI path in ${SETTINGS_PATHS.claudeCode} (Dev mode), or clear it.`)
    return o
  }
  const installed = (): string | undefined => {
    if (cached && d.ok(cached)) return cached
    const found = [d.shell(), path.join(d.home, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', path.join(d.home, '.claude/local/claude')].find((p) => p && path.isAbsolute(p) && d.ok(p))
    return (cached = found)
  }
  if (d.preferInstalled) { const i = installed(); if (i) return i }
  const b = d.bundled()
  if (b && d.ok(b)) return b
  return installed()
}
