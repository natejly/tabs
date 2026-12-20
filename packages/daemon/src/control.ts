import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { daemonCommand } from './service.js'
import { pidAlive, readDaemonState } from './state.js'

// Is a daemon serving this data root, and starting or stopping a hand-started (headless) one.

export interface RunningDaemon { pid: number; standalone: boolean; startedAt: number }

/** The daemon that owns this data root right now (the Tabs app's, or a headless one), or null. */
export function runningDaemon(root: string, alive: (pid: number) => boolean = pidAlive): RunningDaemon | null {
  const d = readDaemonState(root)
  return d && alive(d.pid) ? { pid: d.pid, standalone: d.standalone === true, startedAt: d.startedAt } : null
}

/** A pid from the state file can be reused by an unrelated process after a crash: only signal one whose command line is a daemon. */
export function looksLikeDaemon(pid: number): boolean {
  try { return /daemon|main\.(ts|mjs)/.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 })) } catch { return false }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Waits until a daemon (optionally a specific pid) owns the data root. */
export async function waitForDaemon(root: string, timeoutMs = 15_000, pid?: number): Promise<RunningDaemon | null> {
  for (const end = Date.now() + timeoutMs; Date.now() < end; await pause(250)) {
    const d = runningDaemon(root)
    if (d && (pid === undefined || d.pid === pid)) return d
  }
  return null
}

/** Starts a headless daemon in the background (it outlives this command; output to logs/daemon.log). Not across a reboot: that is `service install`. */
export async function startDaemon(root: string, explicitRoot: boolean): Promise<{ ok: true; pid: number; log: string } | { ok: false; error: string; log: string }> {
  const cmd = daemonCommand()
  mkdirSync(join(root, 'logs'), { recursive: true, mode: 0o700 })
  const log = join(root, 'logs', 'daemon.log')
  const out = openSync(log, 'a', 0o600)
  const env = { ...process.env, ...(explicitRoot ? { BOATHOUSE_DATA_ROOT: root } : {}) }
  const child = spawn(cmd.node, cmd.args, { cwd: cmd.cwd, env, detached: true, stdio: ['ignore', out, out] })
  let exited: number | null = null
  child.on('exit', (code) => { exited = code ?? 1 })
  child.on('error', () => { exited = 1 })
  child.unref()
  for (const end = Date.now() + 15_000; Date.now() < end && exited === null; await pause(250)) {
    if (runningDaemon(root)?.pid === child.pid) return { ok: true, pid: child.pid!, log }
  }
  return { ok: false, error: exited !== null ? `it exited (code ${exited})` : 'it did not start within 15 s', log }
}

/** Stops a headless daemon. The Tabs app's own daemon is the app's to stop (quit Tabs). */
export async function stopDaemon(root: string): Promise<{ ok: boolean; message: string }> {
  const d = runningDaemon(root)
  if (!d) return { ok: true, message: 'No daemon is running.' }
  if (!d.standalone) return { ok: false, message: `The running daemon (pid ${d.pid}) belongs to the Tabs app. Quit Tabs to stop it.` }
  if (!looksLikeDaemon(d.pid)) return { ok: false, message: `pid ${d.pid} does not look like a daemon; not signalling it.` }
  process.kill(d.pid, 'SIGTERM')
  for (let i = 0; i < 40 && pidAlive(d.pid); i++) await pause(250)
  return pidAlive(d.pid) ? { ok: false, message: `pid ${d.pid} did not exit.` } : { ok: true, message: `Stopped the daemon (pid ${d.pid}).` }
}
