import { spawn } from 'node:child_process'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { getRemoteServer } from './local-settings'
import { sseBackoffMs } from './logic'
import { app } from 'electron'
import { dataFile, dataRoot, forkPackaged, launchSpec, logsDir } from './paths'
import { LOCAL_URL, normalizeServerUrl, resolveServer, type RemoteServer } from './remote'
import { reportServerExit } from './crashes'
import { lifecycle } from './state'

const scrubUndefined = (e: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let spawned: { kill(): unknown } | null = null

async function healthy(): Promise<boolean> {
  try {
    return (await fetch(`${serverUrl()}/health`, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

/** Resolves once the server answers /health; spawns it if it is down (rejects after 20 s). Remote mode never spawns: it retries with backoff until the app quits. E2E never spawns either: Playwright already started the server, and a second one would boot on the same data dir and mark live sessions idle. */
export async function ensureServer(): Promise<void> {
  if (await healthy()) return
  if (process.env.BOATHOUSE_E2E === '1') {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (await healthy()) return
      await sleep(400)
    }
    throw new Error('E2E server did not become healthy within 20 s')
  }
  if (remoteServer()) {
    for (let attempt = 0; !lifecycle.isQuitting; ) {
      await sleep(sseBackoffMs(attempt++))
      if (await healthy()) return
    }
    throw new Error('Quit while waiting for the remote server')
  }
  const { BOATHOUSE_GH_TOKEN: _updaterToken, ...rest } = process.env // the updater token is for the main process only
  const env = scrubUndefined({ ...rest, BOATHOUSE_DATA_ROOT: dataRoot() })
  let exited = false
  if (app.isPackaged) {
    const child = forkPackaged('server', [], scrubUndefined(env))
    spawned = child
    child.on('exit', (code) => { exited = true; reportServerExit(code, null, lifecycle.isQuitting) })
  } else {
    const log = openSync(`${logsDir()}/server.log`, 'a')
    const l = launchSpec('server')
    const child = spawn(l.cmd, l.args, { cwd: l.cwd, stdio: ['ignore', log, log], env })
    spawned = child
    closeSync(log)
    child.on('exit', (code, signal) => { exited = true; reportServerExit(code, signal, lifecycle.isQuitting) })
    child.on('error', () => { exited = true })
  }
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

// Resolved once per run: saving a new server in Settings only takes effect after a restart.
let remote: RemoteServer | null | undefined
export const remoteServer = (): RemoteServer | null => (remote === undefined ? (remote = getRemoteServer()) : remote)
let resolved: RemoteServer | undefined
const current = () => (resolved ??= resolveServer(remoteServer(), readLocalToken)) // local token is read after the server is up
export const serverUrl = () => remoteServer()?.url ?? LOCAL_URL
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
