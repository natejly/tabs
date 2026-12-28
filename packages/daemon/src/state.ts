import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LocalExecDaemonState, LocalExecSupervisorState } from '@tabs/protocol'
import { dataRoot } from './settings.js'

export const SUPERVISOR_STALE_MS = 90_000
export const STATE_CHECK_MS = 10_000

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null }
}

export const writePrivate = (file: string, data: unknown) => writePrivateText(file, JSON.stringify(data))

/** Atomic write: temp file in the same dir, fsync, rename. Overwrites keep the existing file's mode; new files get `mode`. */
export function writeAtomic(file: string, data: string | Buffer, mode = 0o600) {
  const tmp = `${file}.${process.pid}.tmp`
  let m = mode
  try { m = statSync(file).mode & 0o7777 } catch { /* new file */ }
  const fd = openSync(tmp, 'w', m)
  try { writeFileSync(fd, data); fsyncSync(fd) } finally { closeSync(fd) }
  chmodSync(tmp, m)
  renameSync(tmp, file)
}

/** Atomic 0600 write of raw text. */
export function writePrivateText(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeAtomic(file, text)
}

/** Read a text file written by writePrivateText (or legacy writePrivate: strips JSON-style surrounding quotes). */
export const readPrivateText = (file: string) => readFileSync(file, 'utf8').trim().replace(/^"(.*)"$/, '$1')

const daemonFile = (root: string) => join(root, 'local-exec-daemon.json')
export const readDaemonState = (root = dataRoot()) => readJson<LocalExecDaemonState>(daemonFile(root))
export const readSupervisor = (root = dataRoot()) => readJson<LocalExecSupervisorState>(join(root, 'local-exec-supervisor.json'))

/** Claim ownership: generation = previous + 1, so any older daemon sees a foreign pid and exits. */
export function claimDaemonState(root = dataRoot(), pid = process.pid, now = Date.now(), standalone = false): LocalExecDaemonState {
  const s = { pid, startedAt: now, generation: (readDaemonState(root)?.generation ?? 0) + 1, ...(standalone ? { standalone: true as const } : {}) }
  writePrivate(daemonFile(root), s)
  return s
}

export const pidAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' } }

/** Tabs is open on this computer. The app writes its heartbeat also while a standalone daemon serves the computer. */
export function appOpen(root = dataRoot(), now = Date.now()): boolean {
  const s = readSupervisor(root)
  return !!s && now - s.at < SUPERVISOR_STALE_MS && pidAlive(s.pid)
}

/**
 * One daemon per computer, decided the same way every time: a live standalone (headless service) daemon always wins.
 * A supervised (desktop) daemon that finds one at start must not claim; it returns that daemon's state so the caller yields.
 */
export function standaloneOwner(root = dataRoot(), ownPid = process.pid, alive: (pid: number) => boolean = pidAlive): LocalExecDaemonState | null {
  const d = readDaemonState(root)
  return d?.standalone && d.pid !== ownPid && alive(d.pid) ? d : null
}

export type ExitReason = 'superseded' | 'unsupervised'

/** Pure exit decision. A missing daemon file is not "superseded". Missing supervisor file counts from startedAt. */
export function exitReason(i: {
  ownPid: number
  daemon: LocalExecDaemonState | null
  supervised: boolean
  supervisor: LocalExecSupervisorState | null
  startedAt: number
  inflight: number
  now: number
  /** Previous check tick; a gap > 3x STATE_CHECK_MS means the process was suspended (Mac sleep), so the heartbeat is stale only because Electron's timer hasn't run yet. */
  lastTick?: number
}): ExitReason | null {
  if (i.daemon && i.daemon.pid !== i.ownPid) return 'superseded'
  if (i.lastTick !== undefined && i.now - i.lastTick > 3 * STATE_CHECK_MS) return null // one tick of grace after resume
  if (i.supervised && i.inflight === 0 && i.now - (i.supervisor?.at ?? i.startedAt) > SUPERVISOR_STALE_MS) return 'unsupervised'
  return null
}
