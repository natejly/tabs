import { spawn, type ChildProcess } from 'node:child_process'
import { CtxWeakMap } from '../../rawctx.js'
import type { Ctx } from '../../ctx.js'
import { findBrowser } from './binary.js'

/**
 * The one-time Chromium download for a server computer that has no Chrome (P77, browser-preview-50; T3's `browser setup`). Playwright's own installer puts Chromium in its cache,
 * which findBrowser already searches, so the Bot's browser starts with no other change. Owner only, one at a time; the output is kept (last 4 KB) for the owner to read.
 */
export const PLAYWRIGHT = 'playwright@1.64.1'
export const setupCommand = (platform: NodeJS.Platform = process.platform): { cmd: string; args: string[] } => ({ cmd: platform === 'win32' ? 'npx.cmd' : 'npx', args: ['--yes', PLAYWRIGHT, 'install', 'chromium'] })
/** Linux hosts also need the shared libraries Chromium links; installing them needs root, so Tabs says the command instead of running sudo. */
export const LINUX_DEPS = `sudo npx ${PLAYWRIGHT} install-deps chromium`

export interface SetupState { state: 'ready' | 'missing' | 'running' | 'failed'; output: string; hint?: string }
const st = new CtxWeakMap<{ child?: ChildProcess; output: string; failed?: boolean }>()
const of = (ctx: Ctx) => st.get(ctx) ?? st.set(ctx, { output: '' }).get(ctx)!
/** Test seam. */
export const runner: { spawn: (cmd: string, args: string[]) => ChildProcess } = { spawn: (cmd, args) => spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }) }

export function setupState(ctx: Ctx): SetupState {
  const s = of(ctx)
  if (s.child) return { state: 'running', output: s.output }
  let have = true
  try { findBrowser() } catch { have = false }
  const hint = process.platform === 'linux' ? LINUX_DEPS : undefined
  return { state: have ? 'ready' : s.failed ? 'failed' : 'missing', output: s.output, ...(hint && !have ? { hint } : {}) }
}

/** Starts the download (no-op while one runs). Returns the state right after starting. */
export function startSetup(ctx: Ctx): SetupState {
  const s = of(ctx)
  if (s.child) return setupState(ctx)
  s.output = ''; s.failed = false
  const { cmd, args } = setupCommand()
  const add = (b: Buffer) => { s.output = (s.output + b.toString()).slice(-4096) }
  const child = runner.spawn(cmd, args)
  s.child = child
  child.stdout?.on('data', add); child.stderr?.on('data', add)
  child.once('error', (e) => { add(Buffer.from(e.message)); s.failed = true; s.child = undefined })
  child.once('exit', (code) => { if (code !== 0) s.failed = true; if (s.child === child) s.child = undefined })
  return setupState(ctx)
}
