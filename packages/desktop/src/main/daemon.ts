import type { CredentialIpcMessage } from '@grokbot/protocol'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { SERVER_URL, dataFile, logsDir, packageDir } from './paths'
import { mintCredential } from './server'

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

/** Spawns the supervised daemon, hands over a credential via IPC, then lets go of it. */
export async function startDaemon(): Promise<void> {
  const id = machineId()
  const credential = await mintCredential(id, hostname())
  writeSupervisor()
  const log = openSync(`${logsDir()}/daemon.log`, 'a')
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts', '--supervised'], {
    cwd: packageDir('daemon'),
    detached: true,
    stdio: ['ignore', log, log, 'ipc'],
    env: { ...process.env, GROKBOT_SERVER_URL: SERVER_URL },
  })
  closeSync(log)
  const msg: CredentialIpcMessage = { type: 'grokbot-local-exec-credential', credential, machineId: id }
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.send(msg, (err) => (err ? reject(err) : resolve()))
  })
  child.disconnect()
  child.unref()
  beat ??= setInterval(writeSupervisor, 30_000)
}

export function stopHeartbeat(): void {
  if (beat) clearInterval(beat)
  beat = null
}
