import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { WorkspaceInfo } from '@tabs/protocol'
import { dataRootId } from '@tabs/protocol/dataroot'
import { cliToken, ownServerProof, type OwnProof } from '@tabs/protocol/proof'
import { IN_USE_EXIT, lockHolder } from '@tabs/protocol/datalock'
import { rememberSecret } from '@tabs/protocol/redact'
import { getBackendState, getRemoteOnly, getRemoteServer, touchBackend } from './local-settings'
import { attachDecision, folderInUse, silentSince, isServerCommand, pidAlive, rotateLog, rotateLogInPlace, sseBackoffMs } from './logic'
import { app } from 'electron'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { dataFile, dataRoot, forkPackaged, launchSpec, logsDir } from './paths'
import { sealedSpawn } from './spawnGuard'
import { KEEPS_EXITING } from './windowLifecycleLogic'
import { LOCAL_URL, resolveServer, type RemoteServer } from './remote'
import { reportServerExit } from './crashes'
import { AdaptiveProbe, classifyProbeError, type ProbeResult } from './probe'
import { raceRoutes, verifyDevice } from './connection'
import { isPairableUrl } from '@tabs/protocol/joinlink'
import { lifecycle } from './state'
import { LAUNCH_WAIT_MS, retryDelayMs, startState, step, wantsLocal, workspaceInfo, type LaunchEvent, type LaunchState } from './workspace'

const scrubUndefined = (e: NodeJS.ProcessEnv): Record<string, string> => Object.fromEntries(Object.entries(e).filter((kv): kv is [string, string] => kv[1] !== undefined))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let spawned: { kill(): unknown; pid?: number } | null = null
let stopping = false
let failures = 0 // consecutive short-lived server runs
let inUseSince = 0 // our servers find another one on this data folder since then (0: the last one did not)

/** Sandboxed canvas thumbnail renderer + the canvas kit runtime, for whichever exist (dev: next to the package; packaged: Resources). */
function renderEnv(): Record<string, string> {
  const [bin, kit] = app.isPackaged
    ? [join(process.resourcesPath, 'bin/boathouse-render'), join(process.resourcesPath, 'canvas-kit/runtime.js')]
    : [join(app.getAppPath(), 'resources/native/boathouse-render'), join(app.getAppPath(), 'out/canvas-kit/runtime.js')]
  return { ...(existsSync(bin) && { TABS_RENDER_BIN: bin }), ...(existsSync(kit) && { TABS_CANVAS_KIT: kit }) }
}

const pidFile = () => dataFile('server.pid')
/** A live pid that is not a Tabs server (pid reuse after a reboot or force-kill) is a stale one. Not proof the other way: the number may now belong to a server of another data folder. */
function isServer(pid: number): boolean {
  if (!pidAlive(pid)) return false
  try { return isServerCommand(execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 2000 })) } catch { return false }
}
const startedPid = (): number => { try { return Number(readFileSync(pidFile(), 'utf8')) } catch { return 0 } }
const localPort = (): number => Number(new URL(LOCAL_URL).port) || 80
/** Is a server that will answer on our port alive for this data folder? The one this app started (server.pid, left when the app was killed), or whichever one holds the folder (`pnpm dev`, the background service). */
function otherServer(): boolean {
  const holder = lockHolder(dataRoot())
  return isServer(startedPid()) || (holder?.port === localPort() && isServer(holder.pid))
}

/** It answers as this computer's own server but cannot prove it, and could not have: no server that proves itself has used this data folder yet. */
const tooOldToProve = (p: OwnProof): boolean => p === 'unknown' && !cliToken(dataRoot())

/** True when a server answers /health and is ours; throws when the port is held by something else: a stray dev/test server would 401 every call, and any program there would be given the owner token. */
async function healthy(): Promise<boolean> {
  if (!remoteServer() && process.env.TABS_E2E !== '1') { // e2e may put a proxy in front of the server, and the proof is bound to the port the server itself hears
    const p = await ownServerProof(serverUrl(), dataRoot(), fetch, 1500)
    if (p === 'down') return false
    if (p !== 'proved' && !tooOldToProve(p)) return heldPort()
    if (p !== 'proved') warnUnverified()
    return true
  }
  let res: Response
  try {
    // Remote links get an adaptive timeout (4-10 s); loopback keeps a short one so a dead local server is noticed fast.
    res = await fetch(`${serverUrl()}/health`, { signal: AbortSignal.timeout(remoteServer() ? probeFor(serverUrl()).timeoutMs() : 1500) })
    if (remoteServer()) probeFor(serverUrl()).record({ ok: res.ok, rttMs: 0, ...(res.ok ? {} : { reason: 'other' as const }) })
  } catch (e) {
    if (remoteServer()) probeFor(serverUrl()).record({ ok: false, reason: classifyProbeError(e), rttMs: 0 })
    return false
  }
  if (!res.ok || remoteServer()) return res.ok // a remote server has its own data folder
  const served = ((await res.json().catch(() => null)) as { dataRootId?: unknown } | null)?.dataRootId
  const verdict = attachDecision(dataRootId(dataRoot()), typeof served === 'string' ? served : undefined)
  if (verdict === 'refuse') return heldPort()
  if (verdict === 'attach-unverified') warnUnverified()
  return true
}
function heldPort(): never {
  const msg = `port ${new URL(serverUrl()).port} is held by another program, or by another Tabs server (a different data folder, or an older version). Quit it, or free the port, then restart the app.`
  console.error('[desktop]', msg)
  throw new Error(msg[0]!.toUpperCase() + msg.slice(1))
}
let warnedUnverified = false
const warnUnverified = (): void => { if (!warnedUnverified) (warnedUnverified = true, console.warn('[desktop] attached to a server that cannot prove it uses this data folder (older build)')) }

/** Resolves once the server answers /health; spawns and supervises it if it is down (rejects only on a crash loop or quit). Remote mode never spawns: it retries with backoff until the app quits. E2E never spawns either: Playwright already started the server, and a second one would boot on the same data dir and mark live sessions idle. */
export async function ensureServer(): Promise<void> {
  await decideWorkspace()
  try { touchBackend(runningBackendId()) } catch { /* last-used is cosmetic */ }
  if (await healthy()) return
  if (process.env.TABS_E2E === '1' && !sealedSpawn(process.env, dataRoot())) {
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
  const { TABS_GH_TOKEN: _updaterToken, ...rest } = process.env // the updater token is for the main process only
  const env = scrubUndefined({ ...rest, TABS_DATA_ROOT: dataRoot(), TABS_STDERR_LOGFILE: '1', TABS_DESKTOP_HOST: '1', ...(homeServer() ? { TABS_INSTANCE_NAME: `${hostname().replace(/\.local$/i, '')} (local)` } : {}), ...renderEnv() }) // stderr lands in logs/server.log, so log.ts must not append it again
  // Another server has this data folder (maybe still booting): wait for it before starting one.
  if (otherServer()) void waitForOther(env)
  else supervise(env)
  // ponytail: waits until healthy; only a crash loop (5 quick exits) gives up. No overall deadline, a slow migration is fine.
  while (!lifecycle.isQuitting) {
    if (await healthy()) return
    if (failures >= 5) throw new Error(KEEPS_EXITING)
    const holder = inUseSince ? lockHolder(dataRoot()) : undefined
    inUseSince = silentSince(inUseSince, existsSync(dataFile('upgrade-progress.json')), Date.now())
    if (inUseSince && (!holder || holder.pid !== spawned?.pid)) {
      const why = folderInUse(holder && pidAlive(holder.pid) ? holder : undefined, localPort(), Date.now() - inUseSince)
      if (why) throw new Error(why)
    }
    await sleep(400)
  }
  throw new Error('Quit while waiting for the server')
}

/** How long a process that looks like this folder's server may keep ours from being tried, while it answers nothing. */
const OTHER_WAIT_MS = 10_000
/**
 * Another server has this data folder: stand by until it answers (the app uses it, as at launch) or is gone, then start ours.
 * The pid can mislead for good (its number reused after a crash or a power cut), so ours is tried after OTHER_WAIT_MS anyway: the folder's own lock decides, and a second server exits before it touches anything.
 */
async function waitForOther(env: Record<string, string>): Promise<void> {
  for (const since = Date.now(); !stopping && !lifecycle.isQuitting; await sleep(500)) {
    if (await healthy().catch(() => false)) return
    if (!otherServer() || Date.now() - since > OTHER_WAIT_MS) return supervise(env)
  }
}

/** Spawns the server and respawns it with backoff whenever it exits on its own. */
function supervise(env: Record<string, string>): void {
  const started = Date.now()
  // The server runs for days and holds server.log open: cap it while it runs, not only at spawn.
  const cap = setInterval(() => rotateLogInPlace(`${logsDir()}/server.log`), 60_000)
  cap.unref()
  const onExit = (code: number | null, signal: string | null) => {
    clearInterval(cap)
    inUseSince = code === IN_USE_EXIT ? inUseSince || Date.now() : 0
    if (!inUseSince) reportServerExit(code, signal, stopping || lifecycle.isQuitting)
    if (spawned?.pid === pid) spawned = null
    try { if (startedPid() === pid) rmSync(pidFile()) } catch { /* already gone */ }
    if (stopping || lifecycle.isQuitting) return
    if (inUseSince) return void waitForOther(env) // not a crash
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

export function readLocalToken(): string {
  const raw = JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token?: string }
  if (!raw.token) throw new Error('server.json has no token')
  return raw.token
}

/**
 * The owner token, for a call to LOCAL_URL that is not this run's own connection: only once the server there proved it is the one using this data folder. While the app works on another server this computer's own may not run,
 * and a tunnel or a second copy of Tabs can hold the port. A server from before the proof counts only when this run started or attached to it.
 */
let ownProved = false
export async function ownServerToken(): Promise<string> {
  const p = await ownServerProof(LOCAL_URL, dataRoot())
  if (p === 'down') throw new Error("This computer's own server does not answer.")
  if (p === 'proved') ownProved = true
  else if (!tooOldToProve(p) || ownProved || run !== 'local') throw new Error(`Another server answers at ${LOCAL_URL}, not this computer's own. Nothing was sent to it.`)
  return readLocalToken()
}

// The configured home server, read once per run: saving a new server in Settings only takes effect after a restart.
let remote: RemoteServer | null | undefined
let homeId = 'local' // the active backend when `remote` was read: what a 'home' run is connected to
const homeServer = (): RemoteServer | null => {
  if (remote === undefined) { remote = getRemoteServer(); homeId = getBackendState().activeId }
  return remote
}
/** The backend this run is connected to (local when the run went local, whatever is active for the next launch). */
export const runningBackendId = (): string => (run === 'home' ? homeId : run === undefined && homeServer() ? homeId : 'local')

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
/** A refreshed device token: later calls in this run use it (the stored copy is written by authRefresh). */
export function adoptRemoteToken(token: string): void {
  const r = homeServer()
  if (!r) return
  remote = { ...r, token }
  rememberSecret(token)
  if (resolved) resolved = remote
}
export const serverUrl = () => remoteServer()?.url ?? LOCAL_URL
export const serverToken = () => current().token

const probes = new Map<string, AdaptiveProbe>()
/** Per-server probe history: timeout and consecutive-failure count. */
export const probeFor = (url: string): AdaptiveProbe => { let p = probes.get(url); if (!p) probes.set(url, (p = new AdaptiveProbe())); return p }

/** Probes `url` with an adaptive timeout and says why it failed. `auth` checks the stored token too (/api/devices/me), so a revoked sign-in is 'unauthorized'. */
export const probeHome = (url: string, o: { auth?: boolean; timeoutMs?: number } = {}): Promise<ProbeResult> =>
  probeFor(url).run(url, { timeoutMs: o.timeoutMs, token: o.auth ? serverToken() : undefined })

/** Does this server's /health answer OK? Home counts as unreachable when it does not, whatever the reason. */
export async function homeAnswers(url: string, timeoutMs?: number): Promise<boolean> {
  return (await probeHome(url, { timeoutMs })).ok
}

/** A backend with extra addresses: race them once at launch and use the fastest (the preferred one when it is close). The stored url never changes. */
async function pickHomeRoute(): Promise<void> {
  const r = homeServer()
  const routes = getBackendState().backends.find((b) => b.id === homeId)?.routes
  if (!r || !routes?.length || wantsLocal(process.argv)) return
  const { best } = await raceRoutes([r.url, ...routes.filter(isPairableUrl)], undefined, undefined, (u) => verifyDevice(u, r.token)) // an unsafe saved address (plain http to a LAN host) is never raced, and the token goes only to an address that proves it is the server
  if (best && best !== r.url) remote = { ...r, url: best }
}

/**
 * Picks home or local for this run. Remote configured: probe home with exponential backoff for LAUNCH_WAIT_MS, then ask the owner ("Use local" or "Keep trying").
 * A relaunch from the prompt passes --workspace=local. The remote setting is never touched, so the next plain launch tries home again.
 */
async function decideWorkspace(): Promise<void> {
  await pickHomeRoute()
  const home = homeServer()
  const remoteOnly = getRemoteOnly()
  let s: LaunchState = startState({ configured: !!home, forceLocal: wantsLocal(process.argv), remoteOnly })
  if (s === 'local') return void (run = 'local')
  await new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined
    let attempt = 0
    const apply = (ev: LaunchEvent) => {
      const next = step(s, ev, remoteOnly && !!home)
      if (next === s) return
      s = next
      clearTimeout(timer)
      if (s === 'probing') (attempt = 0, timer = setTimeout(() => apply('wait-elapsed'), LAUNCH_WAIT_MS)) // "Keep trying" restarts the backoff
      else if (s === 'asking' && !probeFor(home!.url).confirmedDown) (s = 'probing', timer = setTimeout(() => apply('wait-elapsed'), 3000)) // one failed probe is not an outage: ask only after two in a row
      else if (s === 'asking') void askUnreachable(home!.url, 'launch').then((choice) => apply(choice))
      else (run = s, resolve())
    }
    timer = setTimeout(() => apply('wait-elapsed'), LAUNCH_WAIT_MS)
    void (async () => {
      while (!lifecycle.isQuitting && s !== 'home' && s !== 'local') {
        if (await healthy()) apply('ok')
        await sleep(s === 'probing' ? retryDelayMs(attempt++) : 1000) // also while asking: an OK there is ignored, so do not spin
      }
      if (lifecycle.isQuitting && run === undefined) { clearTimeout(timer); reject(new Error('Quit while choosing a workspace')) }
    })()
  })
}

/** Set by index.ts: shows the native "Can't reach your home server" choice. Injected so this file keeps no dialog code. */
let askUnreachable: (homeUrl: string, when: 'launch') => Promise<'work-locally' | 'keep-trying'> = async () => 'keep-trying'
export function setUnreachablePrompt(fn: typeof askUnreachable): void { askUnreachable = fn }

