import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { WorkspaceInfo } from '@boathouse/protocol'
import { dataRootId } from '@boathouse/protocol/dataroot'
import { rememberSecret } from '@boathouse/protocol/redact'
import { getRemoteServer } from './local-settings'
import { attachDecision, isServerCommand, pidAlive, rotateLog, sseBackoffMs } from './logic'
import { app } from 'electron'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { dataFile, dataRoot, forkPackaged, launchSpec, logsDir } from './paths'
import { sealedSpawn } from './spawnGuard'
import { LOCAL_URL, normalizeServerUrl, resolveServer, type RemoteServer } from './remote'
import { reportServerExit } from './crashes'
import { lifecycle } from './state'
import { HOME_WAIT_MS, startState, step, wantsLocal, workspaceInfo, type LaunchEvent, type LaunchState } from './workspace'

const scrubUndefined = (e: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let spawned: { kill(): unknown; pid?: number } | null = null
let stopping = false
let failures = 0 // consecutive short-lived server runs

/** Sandboxed canvas thumbnail renderer + the canvas kit runtime, for whichever exist (dev: next to the package; packaged: Resources). */
function renderEnv(): Record<string, string> {
  const [bin, kit] = app.isPackaged
    ? [join(process.resourcesPath, 'bin/boathouse-render'), join(process.resourcesPath, 'canvas-kit/runtime.js')]
    : [join(app.getAppPath(), 'resources/native/boathouse-render'), join(app.getAppPath(), 'out/canvas-kit/runtime.js')]
  return { ...(existsSync(bin) && { BOATHOUSE_RENDER_BIN: bin }), ...(existsSync(kit) && { BOATHOUSE_CANVAS_KIT: kit }) }
}

const pidFile = () => dataFile('server.pid')
/** A live pid that is not a Boathouse server (pid reuse after a reboot or force-kill) is a stale lock. */
function ownsLock(pid: number): boolean {
  if (!pidAlive(pid)) return false
  try { return isServerCommand(execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 2000 })) } catch { return false }
}
const lockedPid = (): number => { try { return Number(readFileSync(pidFile(), 'utf8')) } catch { return 0 } }

/** True when a server answers /health and is ours; throws when the port is held by a Boathouse server on another data folder (a stray dev/test server would 401 every call). */
async function healthy(): Promise<boolean> {
  let res: Response
  try {
    res = await fetch(`${serverUrl()}/health`, { signal: AbortSignal.timeout(1500) })
  } catch {
    return false
  }
  if (!res.ok || remoteServer()) return res.ok // a remote server has its own data folder
  const served = ((await res.json().catch(() => null)) as { dataRootId?: unknown } | null)?.dataRootId
  const verdict = attachDecision(dataRootId(dataRoot()), typeof served === 'string' ? served : undefined)
  if (verdict === 'refuse') {
    const msg = `port ${new URL(serverUrl()).port} is held by another Tabs server using a different data folder. Quit it, or free the port, then restart the app.`
    console.error('[desktop]', msg)
    throw new Error(msg[0]!.toUpperCase() + msg.slice(1))
  }
  if (verdict === 'attach-unverified' && !warnedUnverified) (warnedUnverified = true, console.warn('[desktop] attached to a server that does not report its data folder (older build)'))
  return true
}
let warnedUnverified = false

/** Resolves once the server answers /health; spawns and supervises it if it is down (rejects only on a crash loop or quit). Remote mode never spawns: it retries with backoff until the app quits. E2E never spawns either: Playwright already started the server, and a second one would boot on the same data dir and mark live sessions idle. */
export async function ensureServer(): Promise<void> {
  await decideWorkspace()
  if (await healthy()) return
  if (process.env.BOATHOUSE_E2E === '1' && !sealedSpawn(process.env, dataRoot())) {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (await healthy()) return
      await sleep(400)
    }
    throw new Error('E2E server did not become healthy within 20 s')
  }
  if (remoteServer()) { // home answered a moment ago (decideWorkspace); a blip here just retries
    for (let attempt = 0; !lifecycle.isQuitting; ) {
      await sleep(sseBackoffMs(attempt++))
      if (await healthy()) return
    }
    throw new Error('Quit while waiting for the remote server')
  }
  const { BOATHOUSE_GH_TOKEN: _updaterToken, ...rest } = process.env // the updater token is for the main process only
  const env = scrubUndefined({ ...rest, BOATHOUSE_DATA_ROOT: dataRoot(), BOATHOUSE_STDERR_LOGFILE: '1', ...(homeServer() ? { BOATHOUSE_INSTANCE_NAME: `${hostname().replace(/\.local$/i, '')} (local)` } : {}), ...renderEnv() }) // stderr lands in logs/server.log, so log.ts must not append it again
  // A live pid on the lock means another server owns this data folder (maybe still booting): wait for it, never start a second.
  const other = lockedPid()
  let waitingOnOther = !!other && ownsLock(other)
  if (!waitingOnOther) supervise(env)
  // ponytail: waits until healthy; only a crash loop (5 quick exits) gives up. No overall deadline, a slow migration is fine.
  while (!lifecycle.isQuitting) {
    if (await healthy()) return
    if (waitingOnOther && !ownsLock(lockedPid())) (waitingOnOther = false, supervise(env)) // the other server died
    if (failures >= 5) throw new Error('Server keeps exiting during startup (see logs/server.log)')
    await sleep(400)
  }
  throw new Error('Quit while waiting for the server')
}

/** Spawns the server and respawns it with backoff whenever it exits on its own. */
function supervise(env: Record<string, string>): void {
  const started = Date.now()
  const onExit = (code: number | null, signal: string | null) => {
    reportServerExit(code, signal, stopping || lifecycle.isQuitting)
    if (spawned?.pid === pid) spawned = null
    try { if (lockedPid() === pid) rmSync(pidFile()) } catch { /* already gone */ }
    if (stopping || lifecycle.isQuitting) return
    failures = Date.now() - started > 60_000 ? 1 : failures + 1
    setTimeout(() => { if (!stopping && !lifecycle.isQuitting && !spawned) supervise(env) }, sseBackoffMs(failures - 1))
  }
  let child: { kill(): unknown; pid?: number }
  if (app.isPackaged) {
    const c = forkPackaged('server', [], env)
    c.on('exit', (code) => onExit(code, null))
    child = c
  } else {
    // Log is an fd, not a pipe: the app reattaches to a still-running server via pidfile, and a piped child would get EPIPE and die when Electron exits. The server's own log.ts redacts.
    rotateLog(`${logsDir()}/server.log`)
    const log = openSync(`${logsDir()}/server.log`, 'a')
    const l = launchSpec('server')
    const c = spawn(l.cmd, l.args, { cwd: l.cwd, stdio: ['ignore', log, log], env })
    closeSync(log)
    c.on('exit', (code, signal) => onExit(code, signal))
    c.on('error', () => onExit(null, null))
    child = c
  }
  spawned = child
  const pid = child.pid
  if (pid) try { writeFileSync(pidFile(), String(pid)) } catch { /* lock is best effort */ }
}

export function stopSpawnedServer(): void {
  stopping = true
  spawned?.kill()
}

function readLocalToken(): string {
  const raw = JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token?: string }
  if (!raw.token) throw new Error('server.json has no token')
  return raw.token
}

// The configured home server, read once per run: saving a new server in Settings only takes effect after a restart.
let remote: RemoteServer | null | undefined
const homeServer = (): RemoteServer | null => (remote === undefined ? (remote = getRemoteServer()) : remote)

// Which server this run uses, fixed once decided (home = the configured remote, local = this Mac's own server). Undecided counts as home so early callers (window CSP, the pending connection) see the configured server.
let run: 'home' | 'local' | undefined
/** The remote this run talks to; null when none is configured or this run went local. Everything remote-only (Touch ID off, https-only login share) keys off this. */
export const remoteServer = (): RemoteServer | null => (run === 'local' ? null : homeServer())
export const workspace = (): WorkspaceInfo => workspaceInfo(run ?? (homeServer() ? 'home' : 'local'), homeServer()?.url)
/** True once this run is decided and connected to home (the drop watch only applies then). */
export const runsOnHome = (): boolean => run === 'home'
const remember = (r: RemoteServer): RemoteServer => (rememberSecret(r.token), r) // local token is read after the server is up
let resolved: RemoteServer | undefined
const current = () => {
  if (resolved) return resolved
  const r = remember(resolveServer(remoteServer(), readLocalToken))
  return run === undefined ? r : (resolved = r) // before the decision the token may be the home one: never cache it
}
export const serverUrl = () => remoteServer()?.url ?? LOCAL_URL
export const serverToken = () => current().token

/** Does this server's /health answer OK? Home counts as unreachable when it does not, whatever the reason. */
export async function homeAnswers(url: string, timeoutMs = 3000): Promise<boolean> {
  try { return (await fetch(`${url}/health`, { signal: AbortSignal.timeout(timeoutMs) })).ok } catch { return false }
}

/**
 * Picks home or local for this run. Remote configured: probe home for HOME_WAIT_MS, then ask the owner ("Work locally" or "Keep trying").
 * A relaunch from the prompt passes --workspace=local. The remote setting is never touched, so the next plain launch tries home again.
 */
async function decideWorkspace(): Promise<void> {
  const home = homeServer()
  let s: LaunchState = startState({ configured: !!home, forceLocal: wantsLocal(process.argv) })
  if (s === 'local') return void (run = 'local')
  await new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined
    const apply = (ev: LaunchEvent) => {
      const next = step(s, ev)
      if (next === s) return
      s = next
      clearTimeout(timer)
      if (s === 'probing') timer = setTimeout(() => apply('wait-elapsed'), HOME_WAIT_MS)
      else if (s === 'asking') void askUnreachable(home!.url, 'launch').then((choice) => apply(choice))
      else (run = s, resolve())
    }
    timer = setTimeout(() => apply('wait-elapsed'), HOME_WAIT_MS)
    void (async () => {
      while (!lifecycle.isQuitting && s !== 'home' && s !== 'local') {
        if (await healthy()) apply('ok')
        await sleep(1000) // also while asking: an OK there is ignored, so do not spin
      }
      if (lifecycle.isQuitting && run === undefined) { clearTimeout(timer); reject(new Error('Quit while choosing a workspace')) }
    })()
  })
}

/** Set by index.ts: shows the native "Can't reach your home server" choice. Injected so this file keeps no dialog code. */
let askUnreachable: (homeUrl: string, when: 'launch' | 'running') => Promise<'work-locally' | 'keep-trying'> = async () => 'keep-trying'
export function setUnreachablePrompt(fn: typeof askUnreachable): void { askUnreachable = fn }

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
