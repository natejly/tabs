import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { SERVER_URL, dataFile, logsDir, packageDir } from './paths'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let spawned: ChildProcess | null = null

async function healthy(): Promise<boolean> {
  try {
    return (await fetch(`${SERVER_URL}/health`, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

/** Resolves once the server answers /health; spawns it if it is down. Rejects after 20 s. */
export async function ensureServer(): Promise<void> {
  if (await healthy()) return
  const log = openSync(`${logsDir()}/server.log`, 'a')
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
    cwd: packageDir('server'),
    stdio: ['ignore', log, log],
    env: process.env,
  })
  spawned = child
  closeSync(log)
  let exited = false
  child.on('exit', () => { exited = true })
  child.on('error', () => { exited = true })
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (await healthy()) return
    if (exited) throw new Error('Server process exited during startup (see logs/server.log)')
    await sleep(400)
  }
  throw new Error('Server did not become healthy within 20 s')
}

export function stopSpawnedServer(): void {
  spawned?.kill()
}

export function readToken(): string {
  const raw = JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token?: string }
  if (!raw.token) throw new Error('server.json has no token')
  return raw.token
}

export async function mintCredential(machineId: string, label: string): Promise<string> {
  const res = await fetch(`${SERVER_URL}/api/uc/credential`, {
    method: 'POST',
    headers: { authorization: `Bearer ${readToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ machineId, label }),
  })
  if (!res.ok) throw new Error(`credential request failed: ${res.status}`)
  return ((await res.json()) as { credential: string }).credential
}
