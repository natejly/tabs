import type { CredentialIpcMessage } from '@grokbot/protocol'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { scrubEnv } from './env'
import { daemonBackoffMs } from './logic'
import { dataFile, logsDir, packageDir } from './paths'
import { mintCredential, serverUrl } from './server'
import { lifecycle } from './state'

function machineId(): string {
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

function writeSupervisor() {
  writeFileSync(dataFile('local-exec-supervisor.json'), JSON.stringify({ pid: process.pid, at: Date.now() }), { mode: 0o600 })
}

/** Spawns the daemon with a fresh credential (handed over via IPC, then disconnected). */
async function spawnOnce(): Promise<ChildProcess> {
  const id = machineId()
  const credential = await mintCredential(id, hostname())
  writeSupervisor()
  const log = openSync(`${logsDir()}/daemon.log`, 'a')
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts', '--supervised'], {
    cwd: packageDir('daemon'),
    detached: true,
    stdio: ['ignore', log, log, 'ipc'],
    env: { ...scrubEnv(process.env), GROKBOT_SERVER_URL: serverUrl(), BOATHOUSE_HOST_APP: app.getName() },
  })
  closeSync(log)
  const msg: CredentialIpcMessage = { type: 'grokbot-local-exec-credential', credential, machineId: id }
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.send(msg, (err) => (err ? reject(err) : resolve()))
  })
  child.disconnect()
  child.unref() // 'exit' still fires while the app runs
  return child
}

/** Starts the daemon and respawns it whenever it exits (2 s -> 60 s backoff; exit 3 = credential rejected, retry fast). */
export function startDaemon(): void {
  beat ??= setInterval(writeSupervisor, 30_000)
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
      console.error('[desktop] daemon:', e)
      again(null)
    }
  }
  void run(0)
}

export function stopHeartbeat(): void {
  if (beat) clearInterval(beat)
  beat = null
}
