import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LocalExecDaemonState, LocalExecSupervisorState } from '@grokbot/protocol'
import { dataRoot } from './settings.js'

export const SUPERVISOR_STALE_MS = 90_000
export const STATE_CHECK_MS = 10_000

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null }
}

export function writePrivate(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, file)
}

const daemonFile = (root: string) => join(root, 'local-exec-daemon.json')
export const readDaemonState = (root = dataRoot()) => readJson<LocalExecDaemonState>(daemonFile(root))
export const readSupervisor = (root = dataRoot()) => readJson<LocalExecSupervisorState>(join(root, 'local-exec-supervisor.json'))

/** Claim ownership: generation = previous + 1, so any older daemon sees a foreign pid and exits. */
export function claimDaemonState(root = dataRoot(), pid = process.pid, now = Date.now()): LocalExecDaemonState {
  const s = { pid, startedAt: now, generation: (readDaemonState(root)?.generation ?? 0) + 1 }
  writePrivate(daemonFile(root), s)
  return s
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
}): ExitReason | null {
  if (i.daemon && i.daemon.pid !== i.ownPid) return 'superseded'
  if (i.supervised && i.inflight === 0 && i.now - (i.supervisor?.at ?? i.startedAt) > SUPERVISOR_STALE_MS) return 'unsupervised'
  return null
}
