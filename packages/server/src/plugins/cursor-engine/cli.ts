import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import { offline } from '../../offline.js'
import { childEnv } from '../claude-code/term.js'
import { killGroup } from '../opencode/cli.js'

export { killGroup }

/**
 * Test seams, unset in production. BOATHOUSE_CURSOR_SDK names a stand-in SDK module (fakesdk.mjs); BOATHOUSE_CURSOR_HOME gives the worker its own HOME, so the SDK's own
 * sign-in file and agent store land in a temp dir and a test never touches the owner's ~/.cursor.
 */
export const TEST_SDK = 'BOATHOUSE_CURSOR_SDK'
export const TEST_HOME = 'BOATHOUSE_CURSOR_HOME'
export const NOT_INSTALLED = 'Cursor is not installed: Boathouse could not load the Cursor SDK. Update or reinstall Boathouse.'
export const SIGNED_OUT = "Cursor isn't signed in. Open Settings, Models, Cursor and choose Sign in with Cursor."
const WORKER = path.join(import.meta.dirname, 'worker.mjs')

/** A sealed server (BOATHOUSE_FAKE_PROVIDER) never loads the real SDK; only a test that names its own SDK and home gets one. */
const sealed = (): boolean => offline() && !process.env[TEST_HOME]

/** The worker and the SDK it will load. Undefined = not installed (no SDK in node_modules, or a bundle with no worker beside it). Sync and cheap: the SDK is only loaded inside the worker. */
export function resolveSdk(): { worker: string; sdk?: string } | undefined {
  if (!fs.existsSync(WORKER)) return undefined
  const t = process.env[TEST_SDK]
  if (t) return fs.existsSync(t) ? { worker: WORKER, sdk: t } : undefined
  if (sealed()) return undefined
  try { createRequire(import.meta.url).resolve('@cursor/sdk'); return { worker: WORKER } } catch { return undefined }
}

/**
 * The worker's environment: the session's scrubbed env (childEnv drops every key, token and BOATHOUSE_ variable, so no Boathouse credential reaches Cursor or the shell it runs,
 * and a CURSOR_API_KEY in the server's env is not used: the SDK's own sign-in is the only credential). Under the test seam HOME is a temp dir.
 */
export function cursorEnv(base: Record<string, string | undefined>): Record<string, string> {
  const e: Record<string, string | undefined> = { ...childEnv(base), NO_OPEN_BROWSER: '1' }
  if (process.versions.electron) e.ELECTRON_RUN_AS_NODE = '1' // the packaged server runs inside Electron; the worker must run as plain Node
  const h = process.env[TEST_HOME]
  if (h) {
    const d = (n: string): string => (fs.mkdirSync(path.join(h, n), { recursive: true }), path.join(h, n))
    Object.assign(e, { HOME: d('home'), XDG_CONFIG_HOME: d('config'), XDG_DATA_HOME: d('data'), XDG_STATE_HOME: d('state'), XDG_CACHE_HOME: d('cache') })
  }
  return Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
}

export interface Worker { pid: number; proc: ChildProcess; /** Resolves when the process has exited. */ exited: Promise<number | null>; kill(): void; write(o: Record<string, unknown>): void; onLine(f: (l: string) => void): void }
const live = new Set<Worker>()
process.on('exit', () => { for (const w of live) killGroup(w.pid) })

/** `node worker.mjs <mode>` in its own process group (SIGKILL takes the worker and the shells it started). Lines on stdout are the worker's events. */
export function startWorker(mode: 'status' | 'login' | 'logout' | 'session', cwd: string, env: Record<string, string | undefined>, o: { onStderr?: (d: string) => void } = {}): Worker {
  const r = resolveSdk()
  if (!r) throw new Error(NOT_INSTALLED)
  const proc = spawn(process.execPath, [r.worker, mode, ...(r.sdk ? [r.sdk] : [])], { cwd, env: cursorEnv(env), detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const pid = proc.pid
  if (!pid) throw new Error('Cursor did not start')
  const exited = new Promise<number | null>((res) => proc.once('exit', (code) => res(code)))
  const listeners: ((l: string) => void)[] = []
  let buf = ''
  proc.stdout!.on('data', (b: Buffer) => {
    buf += b.toString()
    for (let i; (i = buf.indexOf('\n')) >= 0;) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) for (const f of listeners) f(line) }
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
export function once(mode: 'status' | 'logout', ms = 25_000): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try { w = startWorker(mode, os.tmpdir(), process.env) } catch (e) { return reject(e) }
    const t = setTimeout(() => { w.kill(); reject(new Error('Cursor did not answer in time')) }, ms)
    w.onLine((l) => { const m = parseLine(l); if (m?.ev) { clearTimeout(t); w.kill(); resolve(m) } })
    void w.exited.then(() => { clearTimeout(t); reject(new Error('Cursor stopped before it answered')) })
  })
}
