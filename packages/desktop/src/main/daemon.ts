import type { CredentialIpcMessage, DaemonNeedCredentialMessage, DaemonServer, DaemonServersIpcMessage } from '@boathouse/protocol'
import { redact } from '@boathouse/protocol/redact'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { scrubEnv } from './env'
import { bestEffort, daemonBackoffMs } from './logic'
import { app, powerMonitor } from 'electron'
import { dataFile, dataRoot, forkPackaged, launchSpec, logsDir } from './paths'
import { getBackendState } from './local-settings'
import { buildServers, sameServers, standing, startCredential, touchRemotes } from './mesh'
import { desktopEntries, refreshHandoff, standaloneOwner, writeHandoff } from './handoff'
import { LOCAL_URL } from './remote'
import { ownServerToken, runningBackendId, serverUrl } from './server'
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

type Live = { pid?: number; kill(): unknown; post(m: DaemonServersIpcMessage): void }
let current: Live | null = null
let sent: DaemonServer[] = [], told = '' // what the running daemon was last told
const refused = new Set<string>() // servers whose owner removed this computer there
const minted = new Map<string, string>() // credentials by backend; a mint replaces the server's copy, so each is made once
let saidBefore = new Set<string>(), said = new Set<string>() // this runs every 30 s: a server that stays away is logged once
const mintDeps = (stale?: ReadonlySet<string>) => { saidBefore = said; said = new Set(); return { backends: getBackendState().backends, latest: () => getBackendState().backends, localToken: ownServerToken, machineId: machineId(), label: hostname(), fetch, cache: minted, refused, via: { id: runningBackendId(), url: serverUrl() }, ...(stale ? { stale } : {}), log: (m: string) => { said.add(m); if (!saidBefore.has(m)) console.warn('[desktop]', m) } } }

/** The daemon serves every server in the list. Call after a server is added or removed (and with `stale` when one rejected its credential): it mints what is missing and tells the daemon, which connects or drops without a restart. */
export async function syncDaemonServers(stale?: ReadonlySet<string>): Promise<void> {
  if (lifecycle.isQuitting) return
  if (handedTo) { handOff(); return }
  handOff(refreshHandoff)
  if (!current) return
  const servers = await buildServers(mintDeps(stale))
  const now = standing(getBackendState().backends, refused)
  if (!current || (!stale?.size && sameServers(servers, sent) && now === told)) return
  sent = servers; told = now
  current.post({ type: 'boathouse-daemon-servers', servers, refused: [...refused] })
}
/** A standalone daemon (the headless service) owns this computer: this app runs none and hands it its remote backends. */
let handedTo: number | null = null
let handoffError = '' // this runs every 30 s: a file that stays unreadable is logged once
function handOff(write: typeof writeHandoff = writeHandoff): void {
  try { write(dataRoot(), desktopEntries(getBackendState().backends)); handoffError = '' } catch (e) {
    const m = redact(String(e))
    if (m !== handoffError) console.error('[desktop] handoff:', m)
    handoffError = m
  }
}
const onDaemonMessage = (m: unknown) => {
  const n = m as DaemonNeedCredentialMessage
  if (n?.type === 'boathouse-daemon-need-credential' && typeof n.url === 'string') void syncDaemonServers(new Set([n.url.replace(/\/+$/, '')])).catch(() => {})
}

/**
 * Spawns the daemon with a fresh credential (handed over via IPC / parentPort, then dropped).
 * Dev: a detached node child that outlives the app (it self-exits ~90 s after the supervisor heartbeat stops, once idle).
 * Packaged: a utilityProcess that dies with the app (stopDaemon() on quit, so its in-flight commands are cancelled cleanly).
 */
async function spawnOnce(): Promise<{ once(ev: 'exit', cb: (code: number | null) => void): unknown }> {
  const id = machineId()
  const servers = await buildServers(mintDeps())
  const active = getBackendState().backends.find((b) => b.id === runningBackendId()) // the one this run uses, by id: it may be reached at another of its addresses
  const start = startCredential(servers, { urls: [...(active ? [active.url] : []), serverUrl()], noServe: active?.noServe || (!!active && refused.has(active.id)) })
  if ('error' in start) throw new Error(start.error)
  const { credential } = start
  sent = servers; told = standing(getBackendState().backends, refused)
  if (lifecycle.isQuitting) throw new Error('quitting') // a workspace switch relaunches while this was minting: no daemon for the old server
  writeSupervisor()
  const msg: CredentialIpcMessage = { type: 'boathouse-local-exec-credential', credential, machineId: id, servers, refused: [...refused] }
  // This computer's own server, never the active one: the daemon sends it the owner token in server.json (link codes). Which servers to serve is in the message.
  const env = { ...scrubEnv(process.env), BOATHOUSE_SERVER_URL: LOCAL_URL, BOATHOUSE_HOST_APP: 'Tabs', BOATHOUSE_DATA_ROOT: dataRoot() }
  if (app.isPackaged) {
    const child = forkPackaged('daemon', ['--supervised'], env)
    current = { pid: child.pid, kill: () => child.kill(), post: (m) => child.postMessage(m) }
    child.on('message', onDaemonMessage)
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
  child.unref() // 'exit' still fires while the app runs
  child.channel?.unref?.() // the IPC channel (kept for later server-list updates) must not hold the app open
  child.on('message', onDaemonMessage)
  current = { pid: child.pid, kill: () => child.kill(), post: (m) => void child.send(m) } // dev's daemon outlives the app by design; kept so a workspace switch can stop it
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
    const owner = standaloneOwner(dataRoot(), current?.pid)
    if (owner) { // one daemon per computer: never start a second one beside the service
      if (handedTo !== owner.pid) console.warn(`[desktop] a standalone daemon (pid ${owner.pid}) already serves this computer; not starting another. This computer's commands run through its background service; remote backends are handed to it via daemon-servers.json.`)
      handedTo = owner.pid
      current = null
      handOff()
      return
    }
    handedTo = null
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
  void syncDaemonServers().catch(() => {})
  // Servers that were offline when the daemon started get another try; device tokens of idle remotes are kept alive.
  setInterval(() => void syncDaemonServers().catch(() => {}), 30_000).unref()
  // The service may be stopped or started later: re-decide (cheap), so the app takes over again when it is gone and steps aside when it is back.
  setInterval(() => {
    const owner = standaloneOwner(dataRoot(), current?.pid)
    if (handedTo !== null && !owner) { handedTo = null; void run(0) }
    else if (handedTo === null && owner && current) { console.warn(`[desktop] a standalone daemon (pid ${owner.pid}) now serves this computer; stopping this app's daemon`); current.kill() } // it exits "superseded"/yield and run() hands off
  }, 15_000).unref()
  setInterval(() => void touchRemotes(getBackendState().backends, fetch), 6 * 3_600_000).unref()
}

export function stopHeartbeat(): void {
  if (beat) clearInterval(beat)
  beat = null
}

/** Packaged only: the daemon belongs to the app and goes down with it (SIGTERM -> executor.cancelAll). Dev's detached daemon is left to self-exit, unless `force`: a workspace switch must not leave one running against the other server. Only the child this app started. */
export function stopDaemon(force = false): void {
  if (app.isPackaged || force) current?.kill()
}
