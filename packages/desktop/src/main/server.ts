import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { getRemoteServer } from './local-settings'
import { dataFile, logsDir, packageDir } from './paths'
import { normalizeServerUrl, resolveServer } from './remote'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let spawned: ChildProcess | null = null

async function healthy(): Promise<boolean> {
  try {
    return (await fetch(`${serverUrl()}/health`, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

/** Resolves once the server answers /health; spawns it if it is down. Rejects after 20 s. */
export async function ensureServer(): Promise<void> {
  if (await healthy()) return
  if (getRemoteServer()) throw new Error('Remote server is unreachable (check Settings > Server)')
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

function readLocalToken(): string {
  const raw = JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token?: string }
  if (!raw.token) throw new Error('server.json has no token')
  return raw.token
}

const current = () => resolveServer(getRemoteServer(), readLocalToken)
export const serverUrl = () => current().url
export const serverToken = () => current().token

/** Checks /health, then an authed endpoint. Errors never include the token. */
export async function testServer(raw: string, token: string): Promise<{ ok: boolean; error?: string; warning?: string }> {
  const n = normalizeServerUrl(raw)
  if ('error' in n) return { ok: false, error: n.error }
  try {
    const h = await fetch(`${n.url}/health`, { signal: AbortSignal.timeout(5000) })
    if (!h.ok) return { ok: false, error: `/health returned ${h.status}` }
    const a = await fetch(`${n.url}/api/settings`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) })
    if (a.status === 401 || a.status === 403) return { ok: false, error: 'Token rejected' }
    if (!a.ok) return { ok: false, error: `Server returned ${a.status}` }
    return { ok: true, warning: n.warning }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Connection failed' }
  }
}

export async function mintCredential(machineId: string, label: string): Promise<string> {
  const res = await fetch(`${serverUrl()}/api/uc/credential`, {
    method: 'POST',
    headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ machineId, label }),
  })
  if (!res.ok) throw new Error(`credential request failed: ${res.status}`)
  return ((await res.json()) as { credential: string }).credential
}
