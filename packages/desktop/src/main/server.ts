import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { WorkspaceInfo } from '@tabs/protocol'
import { dataRootId, lastingRoot } from '@tabs/protocol/dataroot'
import { IN_USE_EXIT, lockHolder } from '@tabs/protocol/datalock'
import { rememberSecret } from '@tabs/protocol/redact'
import { whoAnswers, type Answerer } from '@tabs/protocol/serverproof'
import { getBackendState, getRemoteOnly, getRemoteServer, touchBackend } from './local-settings'
import { folderInUse, portTaken, silentSince, isServerCommand, pidAlive, rotateLog, rotateLogInPlace, sseBackoffMs, type PortHolder } from './logic'
import { app } from 'electron'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { dataFile, dataRoot, forkPackaged, launchSpec, serverLog, startRoot } from './paths'
import { listenerOn, listening } from './portOwner'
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
const startedPid = (file = pidFile()): number => { try { return Number(readFileSync(file, 'utf8')) } catch { return 0 } }
const localPort = (): number => Number(new URL(LOCAL_URL).port) || 80
/** Is a server that will answer on our port alive for this data folder? The one this app started (server.pid, left when the app was killed), or whichever one holds the folder (`pnpm dev`, the background service). */
function otherServer(): boolean {
  const holder = lockHolder(dataRoot())
  return isServer(startedPid()) || (holder?.port === localPort() && isServer(holder.pid))
}

/** Something other than our server has the port. */
class PortTaken extends Error { constructor(readonly who: PortHolder) { super(who) } }
/** What answers on this computer's own port. */
export const localAnswerer = (timeoutMs?: number): Promise<Answerer> => whoAnswers(LOCAL_URL, dataRoot(), { timeoutMs })
const PATIENT_MS = 5000 // how long a server that is known to run gets to answer: it may be busy
let proved = false // the last answer on this computer's port was the proof that it is this data folder's server
let held = false // the event stream to that server is open. It ends the moment the server does, so until then no other program can have the port
/** events.ts: the event stream opened or ended. After it ends, whatever is on the port has to prove itself before it gets the key again. */
export function streamOpen(on: boolean): void {
  held = on && !remoteServer()
  if (!on) proved = false
}
let checking: Promise<boolean> | undefined
/** Is it this computer's own server that a request sent to its port now would reach? */
const localIsOurs = async (): Promise<boolean> => held || (checking ??= localAnswerer(PATIENT_MS).then((who) => who === 'ours').finally(() => { checking = undefined }))

/** True when this run's server answers. The local one must also prove that it is this data folder's (nothing secret is sent to find out); anything else on its port throws PortTaken. */
async function healthy(timeoutMs?: number): Promise<boolean> {
  if (!remoteServer()) {
    const who = await localAnswerer(timeoutMs)
    proved = who === 'ours'
    if (who === 'ours') return true
    if (who !== 'nobody') throw new PortTaken(who)
    if (failures && !spawned && !inUseSince && (await listening(localPort()))) throw new PortTaken('silent') // ours just ended, and yet something is there
    return false
  }
  try {
    // Remote links get an adaptive timeout (4-10 s).
    const res = await fetch(`${serverUrl()}/health`, { signal: AbortSignal.timeout(probeFor(serverUrl()).timeoutMs()) })
    if (remoteServer()) probeFor(serverUrl()).record({ ok: res.ok, rttMs: 0, ...(res.ok ? {} : { reason: 'other' as const }) })
    return res.ok
  } catch (e) {
    if (remoteServer()) probeFor(serverUrl()).record({ ok: false, reason: classifyProbeError(e), rttMs: 0 })
    return false
  }
}

/** A server of ours that is stopping (the app was just updated) still answers for up to 3 s: only what stays longer is worth a question. */
const STOPPING_MS = 4000
/** healthy(), with the owner asked to free the port for as long as something else has it. `again`: the app was connected before. */
async function answers(again = false): Promise<boolean> {
  for (let since = Date.now(); ; ) {
    try { return await healthy(again ? PATIENT_MS : undefined) } catch (e) {
      if (!(e instanceof PortTaken) || lifecycle.isQuitting) throw e
      if (e.who !== 'silent' && Date.now() - since < STOPPING_MS) { await sleep(400); continue }
      const by = await listenerOn(localPort(), spawned?.pid)
      const why = portTaken(localPort(), e.who === 'bare' && by && isServer(by.pid) ? 'older' : e.who, by)
      console.error('[desktop]', why)
      if (!(await askPortTaken(why, again))) throw new Error(why)
      failures = 0 // ours ended because of it
      since = Date.now()
    }
  }
}
/** Set by index.ts: tells the owner what has the port. True: try again. */
let askPortTaken: (why: string, again: boolean) => Promise<boolean> = async () => false
export function setPortTakenPrompt(fn: typeof askPortTaken): void { askPortTaken = fn }

/** Resolves once the server answers /health; spawns and supervises it if it is down (rejects only on a crash loop or quit). Remote mode never spawns: it retries with backoff until the app quits. E2E never spawns either: Playwright already started the server, and a second one would boot on the same data dir and mark live sessions idle. */
export async function ensureServer(): Promise<void> {
  await decideWorkspace()
  try { touchBackend(runningBackendId()) } catch { /* last-used is cosmetic */ }
  if (await answers()) return
  if (process.env.TABS_E2E === '1' && !sealedSpawn(process.env, dataRoot())) {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (await answers()) return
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
  const env = scrubUndefined({ ...rest, TABS_DATA_ROOT: lastingRoot(dataRoot()) /* the server says which folder is used in its place, also when it is started again */, TABS_STDERR_LOGFILE: '1', TABS_DESKTOP_HOST: '1', ...(homeServer() ? { TABS_INSTANCE_NAME: `${hostname().replace(/\.local$/i, '')} (local)` } : {}), ...renderEnv() }) // stderr lands in logs/server.log, so log.ts must not append it again
  // Another server has this data folder (maybe still booting): wait for it before starting one.
  if (otherServer()) void waitForOther(env)
  else supervise(env)
  // ponytail: waits until healthy; only a crash loop (5 quick exits) gives up. No overall deadline, a slow migration is fine.
  while (!lifecycle.isQuitting) {
    if (await answers()) return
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
  // Settled now: this start may be the one that opens another data folder, and what `dataRoot` says changes under it.
  const opens = startRoot(), logFile = serverLog(opens), logs = dirname(logFile)
  const pidFiles = [...new Set([dataRoot(), opens, dirname(logs)])].map((d) => join(d, 'server.pid')) // all of them: it stays on an earlier one when it cannot open the one it was to
  // The server runs for days and holds server.log open: cap it while it runs, not only at spawn.
  const cap = setInterval(() => rotateLogInPlace(logFile), 60_000)
  cap.unref()
  const onExit = (code: number | null, signal: string | null) => {
    clearInterval(cap)
    inUseSince = code === IN_USE_EXIT ? inUseSince || Date.now() : 0
    if (!inUseSince) {
      streamOpen(false)
      reportServerExit(code, signal, stopping || lifecycle.isQuitting)
    }
    if (spawned?.pid === pid) spawned = null
    for (const f of pidFiles) try { if (startedPid(f) === pid) rmSync(f) } catch { /* already gone */ }
    if (stopping || lifecycle.isQuitting) return
    if (inUseSince) return void waitForOther(env) // not a crash
    failures = Date.now() - started > 60_000 ? 1 : failures + 1
    setTimeout(() => { if (!stopping && !lifecycle.isQuitting && !spawned) supervise(env) }, sseBackoffMs(failures - 1))
  }
  let child: { kill(): unknown; pid?: number }
  if (app.isPackaged) {
    const c = forkPackaged('server', [], env, logs)
    c.on('exit', (code) => onExit(code, null))
    child = c
  } else {
    // Log is an fd, not a pipe: the app reattaches to a still-running server via pidfile, and a piped child would get EPIPE and die when Electron exits. The server's own log.ts redacts.
    rotateLog(logFile)
    const log = openSync(logFile, 'a')
    const l = launchSpec('server')
    const c = spawn(l.cmd, l.args, { cwd: l.cwd, stdio: ['ignore', log, log], env })
    closeSync(log)
    c.on('exit', (code, signal) => onExit(code, signal))
    c.on('error', () => onExit(null, null))
    child = c
  }
  spawned = child
  const pid = child.pid
  if (pid) for (const f of pidFiles) try { writeFileSync(f, String(pid)) } catch { /* lock is best effort */ }
}

export function stopSpawnedServer(): void {
  stopping = true
  spawned?.kill()
}
/** After stopSpawnedServer: resolves once that server has ended (its plugins get 3 s), or after `ms`. */
export async function serverGone(ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; spawned && Date.now() < end;) await sleep(50)
}

export function readLocalToken(): string {
  const raw = JSON.parse(readFileSync(dataFile('server.json'), 'utf8')) as { token?: string }
  if (!raw.token) throw new Error('server.json has no token')
  return raw.token
}

/** May a request of the app's windows to this computer's own port go out? Also when the home server is reached at that very address (a tunnel): the window then holds that server's token, not this computer's. */
export const windowMayAsk = async (): Promise<boolean> => {
  const home = remoteServer()
  return (!!home && new URL(home.url).origin === new URL(LOCAL_URL).origin) || localIsOurs()
}

/** The owner token for a call to this computer's own server, whichever server the run is on: only while the program on the port is that server. */
export async function localToken(): Promise<string> {
  if (!(await localIsOurs())) throw new Error("This computer's own server is not running")
  return readLocalToken()
}
/** The token for any single call. The event stream can be closed for seconds, or for as long as the owner is asked about the port, while the server is there: then the server is asked to prove itself. */
export const checkedToken = async (): Promise<string> => (remoteServer() ? serverToken() : localToken())
/** The token for a new event stream. Always a fresh proof: how long ago the last one was says nothing about what has the port now. The owner is told when it is another program. */
export async function streamToken(): Promise<string> {
  if (!remoteServer() && !(await answers(true))) throw new Error('The Tabs server is not running')
  return serverToken()
}
/** The token for the app's own windows. They keep it while the server is away: window.ts lets their requests through only to the real one. */
export const windowToken = (): string => (remoteServer() ? serverToken() : remember({ url: LOCAL_URL, token: readLocalToken() }).token)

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
  if (!remoteServer() && !held && !proved) throw new Error('Not connected to the Tabs server') // whatever is on the port, it gets no token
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
/** For the event stream and what it reads as it opens: throws while the stream to this computer's own server is closed. Everything else: checkedToken(). */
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

