import { SETTINGS_PATHS } from '@boathouse/protocol'
import { deprioritize } from '@boathouse/protocol/priority'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import { offline } from '../../offline.js'
import { resourcePath } from '../../resources.js'
import { childEnv } from '../claude-code/term.js'
import { killGroup } from '../codex-cli/cli.js'
import { PLAIN_BASH } from './hooks.js'

export { killGroup }

/**
 * Test seams, unset in production. BOATHOUSE_CURSOR_SDK names a stand-in SDK module (fakesdk.mjs); BOATHOUSE_CURSOR_HOME gives the worker its own HOME, so the SDK's own
 * sign-in file and agent store land in a temp dir and a test never touches the owner's ~/.cursor.
 */
export const TEST_SDK = 'BOATHOUSE_CURSOR_SDK'
export const TEST_HOME = 'BOATHOUSE_CURSOR_HOME'
export const NOT_INSTALLED = 'Cursor is not installed: Tabs could not load the Cursor SDK. Update or reinstall Tabs, and make sure Node 22.13 or newer is installed.'
export const SIGNED_OUT = `Cursor isn't signed in. Open ${SETTINGS_PATHS.engineSetup} > Cursor SDK and choose Sign in with Cursor.`
/** Source runs use the file beside this one; the packaged app has it at Resources/server/cursor-worker.mjs (scripts/cursor-stage.mjs), where `@cursor/sdk` sits in Resources/server/node_modules. */
const WORKER = process.env.BOATHOUSE_RESOURCES ? resourcePath('server', 'cursor-worker.mjs') : path.join(import.meta.dirname, 'worker.mjs')
/** The hook command Cursor runs before every tool call (hooks.ts); staged beside the worker. */
export const HOOK = process.env.BOATHOUSE_RESOURCES ? resourcePath('server', 'cursor-hook.mjs') : path.join(import.meta.dirname, 'hook.mjs')
/** Where the SDK's own sign-in lives (a link is made to it, never a read). */
export const realHome = (): string => (process.env[TEST_HOME] ? path.join(process.env[TEST_HOME]!, 'home') : os.homedir())

/** A sealed server (BOATHOUSE_FAKE_PROVIDER) never loads the real SDK; only a test that names its own SDK and home gets one. */
const sealed = (): boolean => offline() && !process.env[TEST_HOME]

export const ZSH = '/bin/zsh'
const nodeOk = (p: string): boolean => {
  try { fs.accessSync(p, fs.constants.X_OK); const [a, b] = execFileSync(p, ['-v'], { encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL' }).trim().replace(/^v/, '').split('.').map(Number); return a! > 22 || (a === 22 && b! >= 13) } catch { return false }
}
let nodeBin: string | null | undefined
/** The Node that runs the worker. In the packaged app `process.execPath` is Electron with the RunAsNode fuse off, so it cannot; a real Node 22.13+ (the SDK's minimum) is looked up like the other CLIs. Undefined = none. */
export function resolveNode(): string | undefined {
  if (!process.versions.electron) return process.execPath
  if (nodeBin !== undefined) return nodeBin ?? undefined
  const home = os.homedir()
  const known = ['/opt/homebrew/bin/node', '/usr/local/bin/node', path.join(home, '.volta/bin/node')].find(nodeOk)
  let found = known
  if (!found) try { const p = execFileSync(process.env.SHELL || (fs.existsSync(ZSH) ? ZSH : '/bin/sh'), ['-ilc', 'command -v node'], { timeout: 3000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], killSignal: 'SIGKILL' }).trim().split('\n').pop(); if (p && path.isAbsolute(p) && nodeOk(p)) found = p } catch { /* none */ }
  nodeBin = found ?? null
  return found
}

/** The worker and the SDK it will load. Undefined = not installed (no SDK in node_modules, or a bundle with no worker beside it). Sync and cheap: the SDK is only loaded inside the worker. */
export function resolveSdk(): { worker: string; sdk?: string } | undefined {
  if (!fs.existsSync(WORKER) || !resolveNode()) return undefined
  const t = process.env[TEST_SDK]
  if (t) return fs.existsSync(t) ? { worker: WORKER, sdk: t } : undefined
  if (sealed()) return undefined
  try { createRequire(WORKER).resolve('@cursor/sdk'); return { worker: WORKER } } catch { return undefined }
}

/** Linux: the SDK's own sandbox program, for the preflight (claude-code/sandboxfix.ts). Undefined under a test's stand-in SDK. */
export function sandboxHelper(): string | undefined {
  if (process.platform !== 'linux' || process.env[TEST_SDK] || sealed()) return undefined
  try {
    const sdk = createRequire(WORKER).resolve('@cursor/sdk')
    return createRequire(sdk).resolve(`@cursor/sdk-linux-${process.arch}/bin/cursorsandbox`)
  } catch { return undefined }
}

/**
 * The worker's environment: the session's scrubbed env (childEnv drops every key, token and BOATHOUSE_ variable, so no Boathouse credential reaches Cursor or the shell it runs,
 * and a CURSOR_API_KEY in the server's env is not used: the SDK's own sign-in is the only credential). Under the test seam HOME is a temp dir.
 */
/** Beyond childEnv: agent sockets, loader and proxy hooks, cloud and password-manager credentials, and the SDK's own endpoint overrides (a changed backend or website would send the sign-in elsewhere). */
const DROP = /^(SSH_AUTH_SOCK|SSH_AGENT_PID|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|CURSOR_.*|GIT_ASKPASS|GIT_SSH|GIT_SSH_COMMAND|GIT_EXEC_PATH|GIT_TEMPLATE_DIR|SSH_ASKPASS|OP_.*|AWS_.*|AZURE_.*|ARM_.*|GCP_.*|GOOGLE_.*|GCLOUD_.*|CLOUDSDK_.*|KUBE.*|DOCKER_.*|VAULT_.*|NPM_CONFIG_.*|LD_.*|DYLD_.*|BASH_ENV|ENV|PYTHONSTARTUP|PYTHONPATH)$/i
export function cursorEnv(base: Record<string, string | undefined>, home?: string): Record<string, string> {
  const e: Record<string, string | undefined> = { ...childEnv(base), NO_OPEN_BROWSER: '1' }
  for (const k of Object.keys(e)) if (DROP.test(k) && !k.startsWith('FAKE_CURSOR_')) delete e[k]
  // The SDK runs each hook as `$SHELL -lc '...'`: a startup file the agent writes in HOME must not be able to answer for the hook. zsh with ZDOTDIR on an empty folder reads none of HOME's, and BASH_ENV/ENV are dropped above.
  // Most Linux systems have no zsh: there it is bash through a watched, read-only wrapper that is never a login shell (hooks.ts prepareHome).
  e.SHELL = fs.existsSync(ZSH) ? ZSH : home ? path.join(home, PLAIN_BASH) : '/bin/sh'
  e.ZDOTDIR = fs.existsSync('/var/empty') ? '/var/empty' : '/nonexistent'
  if (home) Object.assign(e, { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_STATE_HOME: path.join(home, '.local', 'state'), XDG_CACHE_HOME: path.join(home, '.cache') })
  const h = process.env[TEST_HOME]
  if (h && !home) {
    const d = (n: string): string => (fs.mkdirSync(path.join(h, n), { recursive: true }), path.join(h, n))
    Object.assign(e, { HOME: d('home'), XDG_CONFIG_HOME: d('config'), XDG_DATA_HOME: d('data'), XDG_STATE_HOME: d('state'), XDG_CACHE_HOME: d('cache') })
  }
  return Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
}

/** The worker's own command line, exactly: `<node> <worker> session <id> [sdk]`, where the worker is the source file or the packaged Resources/server/cursor-worker.mjs. Anything else (another process that merely mentions the path) is not ours. */
export const WORKER_CMD = /^(.*\/)?node\S* (?!-).*\/(plugins\/cursor-engine\/worker\.mjs|server\/cursor-worker\.mjs) session [\w-]+( \S+)?$/

export interface Worker { pid: number; proc: ChildProcess; /** Resolves when the process has exited. */ exited: Promise<number | null>; kill(): void; write(o: Record<string, unknown>): void; onLine(f: (l: string) => void): void }
const live = new Set<Worker>()
process.on('exit', () => { for (const w of live) killGroup(w.pid) })

/** `node worker.mjs <mode>` in its own process group (SIGKILL takes the worker and the shells it started). Lines on stdout are the worker's events. */
export const MAX_LINE = 8 * 1024 * 1024
export function startWorker(mode: 'status' | 'login' | 'logout' | 'session', cwd: string, env: Record<string, string | undefined>, o: { onStderr?: (d: string) => void; sessionId?: string; home?: string; onOverflow?: () => void } = {}): Worker {
  const r = resolveSdk()
  if (!r) throw new Error(NOT_INSTALLED)
  const proc = spawn(resolveNode()!, [r.worker, mode, ...(mode === 'session' ? [o.sessionId ?? 'none'] : []), ...(r.sdk ? [r.sdk] : [])], { cwd, env: cursorEnv(env, o.home), detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const pid = proc.pid
  if (!pid) throw new Error('Cursor did not start')
  deprioritize(pid)
  const exited = new Promise<number | null>((res) => proc.once('exit', (code) => res(code)))
  const listeners: ((l: string) => void)[] = []
  let buf = ''
  let scan = 0 // only new bytes are searched for a newline, so one huge line costs O(n), not O(n^2)
  proc.stdout!.on('data', (b: Buffer) => {
    buf += b.toString()
    for (let i; (i = buf.indexOf('\n', scan)) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); scan = 0; if (line.trim()) for (const f of listeners) f(line) }
    scan = buf.length
    if (buf.length > MAX_LINE) { buf = ''; scan = 0; killGroup(pid); o.onOverflow?.() } // a worker that never ends a line is not trusted with memory
  })
  proc.stderr!.on('data', (b: Buffer) => o.onStderr?.(b.toString()))
  proc.stdin!.on('error', () => undefined) // a dead worker: the exit handler reports it
  const w: Worker = { pid, proc, exited, kill: () => killGroup(pid), write: (m) => void proc.stdin!.write(JSON.stringify(m) + '\n'), onLine: (f) => void listeners.push(f) }
  live.add(w)
  void exited.then(() => live.delete(w))
  return w
}

/** A line from the worker, or undefined when it is not one JSON object (the worker's own noise, a malformed event): never throws. */
export function parseLine(l: string): Record<string, any> | undefined {
  try { const j = JSON.parse(l); return j && typeof j === 'object' && !Array.isArray(j) ? j : undefined } catch { return undefined }
}

/** Run a one-shot worker mode (status, logout) and return its first event; SIGKILL on the deadline. */
export function once(mode: 'status' | 'logout', ms = 25_000, home?: string): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try { w = startWorker(mode, os.tmpdir(), process.env, { home, onOverflow: () => { clearTimeout(t); reject(new Error('Cursor sent an oversized answer and was stopped.')) } }) } catch (e) { return reject(e) }
    const t: ReturnType<typeof setTimeout> = setTimeout(() => { w.kill(); reject(new Error('Cursor did not answer in time')) }, ms)
    w.onLine((l) => { const m = parseLine(l); if (m?.ev) { clearTimeout(t); w.kill(); resolve(m) } })
    void w.exited.then(() => { clearTimeout(t); reject(new Error('Cursor stopped before it answered')) })
  })
}
