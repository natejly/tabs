import { SETTINGS_PATHS } from '@boathouse/protocol'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import { offline } from '../../offline.js'

export interface CliDeps { shell: () => string | undefined; bundled: () => string | undefined; home: string; ok: (p: string) => boolean
  /** Try the owner's installed CLI before the SDK's bundled binary (the one whose login `claude auth status` reports). */
  preferInstalled?: boolean
  /** What a binary answers to `--version` ("2.1.358"), or undefined when it does not say. */
  version?: (p: string) => string | undefined }
// The SDK's native binary lives in an optional platform package: beside the SDK itself (pnpm dev) or beside the server bundle (packaged app).
function bundledBinary(): string | undefined {
  const sub = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude${process.platform === 'win32' ? '.exe' : ''}`
  const roots = [() => createRequire(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk')), () => createRequire(import.meta.url)]
  for (const r of roots) { try { const p = r().resolve(sub); if (defaults.ok(p)) return p } catch { /* try next */ } }
  return undefined
}
const versions = new Map<string, string | undefined>()
/** Asked once per file: an update is a new file (or a new target behind the same link), so it is asked again. */
function versionOf(p: string): string | undefined {
  if (offline()) return undefined // a sealed server never runs the owner's claude
  try {
    const real = fs.realpathSync(p)
    const key = `${real}:${fs.statSync(real).mtimeMs}`
    if (!versions.has(key)) versions.set(key, /\d+\.\d+\.\d+/.exec(execFileSync(real, ['--version'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))?.[0])
    return versions.get(key)
  } catch { return undefined }
}
/** Whether version `a` is higher than `b`. Unknown is never newer. */
export function newerVersion(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i]! > (y[i] ?? 0)
}
const defaults: CliDeps = {
  version: versionOf,
  // packaged GUI apps get a minimal PATH, so ask the user's login shell
  shell: () => { if (offline()) return undefined; try { return execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'command -v claude'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop() || undefined } catch { return undefined } },
  bundled: bundledBinary,
  home: os.homedir(),
  ok: (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile() } catch { return false } },
}
let cached: string | undefined
/** When nothing installed was found beside a bundled binary: not looked for again for a while (each look runs the login shell). */
let noneAt = 0
const NONE_MS = 5 * 60_000
export const resetCliCache = (): void => { cached = undefined; noneAt = 0 }

/** Absolute path of the Claude binary to run: settings override, else the newer of the SDK's bundled native binary and an installed CLI (a new model needs a CLI that knows it, and the installed one updates itself); undefined lets the SDK decide. Throws when the settings override is set but not executable. */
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
  if (!b || !d.ok(b)) return installed()
  if (Date.now() - noneAt < NONE_MS) return b
  const i = installed()
  if (!i) noneAt = Date.now()
  return i && newerVersion(d.version?.(i), d.version?.(b)) ? i : b
}
