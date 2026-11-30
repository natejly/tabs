import type { CredentialIpcMessage } from '@boathouse/protocol'
import { redact } from '@boathouse/protocol/redact'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { scrubEnv } from './env'
import { bestEffort, daemonBackoffMs } from './logic'
import { app, powerMonitor } from 'electron'
import { dataFile, dataRoot, forkPackaged, launchSpec, logsDir } from './paths'
import { mintCredential, serverUrl } from './server'
import { lifecycle } from './state'

export function machineId(): string {
  const f = dataFile('machine-id')
  if (existsSync(f)) {
    const id = readFileSync(f, 'utf8').trim()
    if (id) return id
  }
  const id = randomUUID()
  writeFileSync(f, id, { mode: 0o600 })
  return id
}

let beat: NodeJS.Timeout | null = null

const writeSupervisor = bestEffort(
  () => writeFileSync(dataFile('local-exec-supervisor.json'), JSON.stringify({ pid: process.pid, at: Date.now() }), { mode: 0o600 }),
  (e) => console.error('[desktop] supervisor heartbeat:', redact(String(e))),
)

let current: { kill(): unknown } | null = null

/**
 * Spawns the daemon with a fresh credential (handed over via IPC / parentPort, then dropped).
 * Dev: a detached node child that outlives the app (it self-exits ~90 s after the supervisor heartbeat stops, once idle).
 * Packaged: a utilityProcess that dies with the app (stopDaemon() on quit, so its in-flight commands are cancelled cleanly).
 */
async function spawnOnce(): Promise<{ once(ev: 'exit', cb: (code: number | null) => void): unknown }> {
  const id = machineId()
  const credential = await mintCredential(id, hostname())
  if (lifecycle.isQuitting) throw new Error('quitting') // a workspace switch relaunches while this was minting: no daemon for the old server
  writeSupervisor()
  const msg: CredentialIpcMessage = { type: 'boathouse-local-exec-credential', credential, machineId: id }
  const env = { ...scrubEnv(process.env), BOATHOUSE_SERVER_URL: serverUrl(), BOATHOUSE_HOST_APP: 'Tabs', BOATHOUSE_DATA_ROOT: dataRoot() }
  if (app.isPackaged) {
    const child = forkPackaged('daemon', ['--supervised'], env)
    current = child
    child.postMessage(msg)
    return child
  }
  const log = openSync(`${logsDir()}/daemon.log`, 'a')
  const l = launchSpec('daemon')
  const child = spawn(l.cmd, [...l.args, '--supervised'], { cwd: l.cwd, detached: true, stdio: ['ignore', log, log, 'ipc'], env })
  closeSync(log)
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.send(msg, (err) => (err ? reject(err) : resolve()))
  })
  child.disconnect()
  child.unref() // 'exit' still fires while the app runs
  current = child // dev's daemon outlives the app by design; kept so a workspace switch can stop it
  return child
}

/** Starts the daemon and respawns it whenever it exits (2 s -> 60 s backoff; exit 3 = credential rejected, retry fast). */
export function startDaemon(): void {
  if (!beat) {
    beat = setInterval(writeSupervisor, 30_000)
    // After sleep the daemon's check can run before this interval; beat right away on wake.
    powerMonitor.on('resume', () => writeSupervisor())
    powerMonitor.on('unlock-screen', () => writeSupervisor())
  }
  const run = async (attempt: number): Promise<void> => {
    if (lifecycle.isQuitting) return
    const startedAt = Date.now()
    const again = (code: number | null) => {
      if (lifecycle.isQuitting) return
      const next = Date.now() - startedAt > 60_000 || code === 3 ? 0 : attempt + 1
      setTimeout(() => void run(next), code === 3 ? 500 : daemonBackoffMs(next === 0 ? 0 : attempt))
    }
    try {
      const child = await spawnOnce()
      child.once('exit', again)
    } catch (e) {
      console.error('[desktop] daemon:', redact(String((e as Error)?.stack ?? e)))
      again(null)
    }
  }
  void run(0)
}

export function stopHeartbeat(): void {
  if (beat) clearInterval(beat)
  beat = null
}

/** Packaged only: the daemon belongs to the app and goes down with it (SIGTERM -> executor.cancelAll). Dev's detached daemon is left to self-exit, unless `force`: a workspace switch must not leave one running against the other server. Only the child this app started. */
export function stopDaemon(force = false): void {
  if (app.isPackaged || force) current?.kill()
}
