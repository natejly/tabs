import '@tabs/protocol/envcompat' // first: later modules read env as they load
import { existsSync, readFileSync, unwatchFile, watchFile } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { CredentialIpcMessage, DaemonNeedCredentialMessage, DaemonServersIpcMessage, Platform, UcHelloRequest } from '@tabs/protocol'
import { CHUNKED_TRANSFER } from '@tabs/protocol'
import { leaveAppBundle } from '@tabs/protocol/dataroot'
import { resolveLoginPath } from '@tabs/protocol/loginpath'
import { createAudit } from './audit.js'
import { scrubProcessEnv } from './env.js'
import { machineId as readMachineId } from './machine-id.js'
import { makeLinkOffer } from './linkoffer.js'
import { createMesh, specsFrom, type ServerSpec } from './mesh.js'
import { effectivePermission } from './permission.js'
import { checkDevice, loadServers, mintCredential, serversFile, tokenKey, urlKey } from './servers.js'
import { createStatusWriter } from './status.js'
import { dataRoot, loadSettings } from './settings.js'
import { createGuard, createSpawnRegistry, reapOrphans } from './spawnreg.js'
import { createSupervisorHost } from './supervisor.js'
import { startWatchdog } from './watchdog.js'
import { STATE_CHECK_MS, claimDaemonState, exitReason, readDaemonState, readSupervisor, standaloneOwner } from './state.js'

/** Fresh per process: the server fails what the previous process held when this changes. */
const bootId = randomUUID()
const log = (m: string) => console.log(`[daemon ${new Date().toISOString()}] ${m}`)
const supervised = process.argv.includes('--supervised')
const serverUrl = process.env.TABS_SERVER_URL || 'http://localhost:4000'
const root = dataRoot()
resolveLoginPath(process.env, { cacheFile: join(root, 'login-path.json') }) // GUI-started daemon has a bare PATH; host_shell, ptys and tools inherit this one
const left = leaveAppBundle(root) // shells and tools inherit cwd; never the signed bundle
if (left) log(left)
const envCredential = process.env.TABS_UC_CREDENTIAL
scrubProcessEnv() // D2: nothing secret stays in the daemon's own env (or leaks into shells)

type ParentPort = { once(ev: 'message', cb: (e: { data: unknown }) => void): void; on(ev: 'message', cb: (e: { data: unknown }) => void): void; postMessage(m: unknown): void }
const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort

/** Messages from the desktop app after start: the whole server list again (a server added or removed, a credential re-minted). */
function onDesktopMessage(cb: (m: unknown) => void) {
  if (parentPort) parentPort.on('message', (e) => cb(e.data))
  else if (process.send && process.connected) process.on('message', cb)
}
const tellDesktop = (m: DaemonNeedCredentialMessage) => { if (parentPort) parentPort.postMessage(m); else if (process.send && process.connected) process.send(m) }

/** What to serve: env credential, else the desktop's list over IPC, else (standalone) this box's own server plus every server in daemon-servers.json, each minted with its own token. */
async function initialServers(id: string): Promise<{ specs: ServerSpec[]; standalone: boolean; machineId: string }> {
  if (envCredential) return { specs: [{ url: serverUrl, credential: envCredential }], standalone: false, machineId: id }
  if (parentPort || (process.send && process.connected)) { // started by the desktop app (packaged utilityProcess, or dev child)
    const msg = await new Promise<CredentialIpcMessage | null>((res) => {
      const t = setTimeout(() => res(null), 10_000)
      const got = (m: unknown) => { if ((m as CredentialIpcMessage)?.type === 'boathouse-local-exec-credential') { clearTimeout(t); res(m as CredentialIpcMessage) } }
      if (parentPort) parentPort.once('message', (e) => got(e.data)); else process.on('message', got)
    })
    if (msg) return { specs: msg.servers?.length ? specsFrom(msg.servers) : [{ url: serverUrl, credential: msg.credential }], standalone: false, machineId: msg.machineId }
    log('no credential from the desktop app within 10 s; trying standalone mint')
  }
  const specs = standaloneSpecs(id)
  if (!specs.length) throw new Error(`no credential: set TABS_UC_CREDENTIAL or start the server (missing ${join(root, 'server.json')})`)
  return { specs, standalone: true, machineId: id }
}

/** This box's own server (owner token in server.json: home) plus the joined servers (device token each). Re-read on every reload. */
function standaloneSpecs(id: string): ServerSpec[] {
  const own = join(root, 'server.json')
  const specs: ServerSpec[] = []
  if (existsSync(own)) {
    specs.push({ url: serverUrl, mint: () => mintCredential(serverUrl, (JSON.parse(readFileSync(own, 'utf8')) as { token: string }).token, id) })
  }
  for (const e of loadServers(root)) {
    if (existsSync(own) && urlKey(e.url) === urlKey(serverUrl)) continue // the box's own server wins: it is home there. An account that joined the server of another account here has none of its own
    specs.push(fileSpec(e, id))
  }
  return specs
}

/** A desktop-supervised daemon also serves servers listed in daemon-servers.json that the app did not send itself (entries the app handed over are in its own list already). */
function extraSpecs(id: string, have: readonly ServerSpec[]): ServerSpec[] {
  const seen = new Set(have.map((s) => urlKey(s.url)))
  return loadServers(root).filter((e) => e.source !== 'desktop' && !seen.has(urlKey(e.url))).map((e) => fileSpec(e, id))
}

/** A daemon-servers.json entry: minted with its device token; a re-join (new token, same address) reconnects with the new one. */
const fileSpec = (e: { url: string; deviceToken: string }, id: string): ServerSpec => ({ url: e.url, key: tokenKey(e.deviceToken), mint: () => mintCredential(e.url, e.deviceToken, id) })

/** A device token idles out after 30 days unused, and the daemon uses it only to mint: touch each one now and then so a computer that stays connected stays paired. */
const TOUCH_TOKENS_MS = 12 * 3_600_000
function touchTokens(): void {
  for (const e of loadServers(root)) {
    void checkDevice(e.url, e.deviceToken).then((r) => {
      if (!r.ok && (r.status === 401 || r.status === 403)) log(`[${e.url}] the server no longer accepts this computer's device token (HTTP ${r.status}); join again with a new code: tabs-daemon join ${e.url} <code>`)
    })
  }
}

/** Addresses of every interface: a change (Wi-Fi switch, Tailscale up/down, VPN) means sockets may be dead. */
const netSignature = (): string => Object.entries(networkInterfaces()).flatMap(([n, a]) => (a ?? []).filter((x) => !x.internal).map((x) => `${n}=${x.address}`)).sort().join(',')

/** Exit code the desktop reads as "a standalone daemon owns this computer: do not respawn". */
const YIELD_EXIT = 4

async function main() {
  const { specs: first, standalone, machineId: id } = await initialServers(readMachineId(root))
  const owner = supervised && !standalone ? standaloneOwner(root) : null
  if (owner) { // one daemon per computer: the headless service wins, the app hands its servers to it
    log(`yielding: a standalone daemon (pid ${owner.pid}) already serves this computer; this supervised one (pid ${process.pid}) exits and will not be respawned`)
    process.exit(YIELD_EXIT)
  }
  const me = claimDaemonState(root, process.pid, Date.now(), standalone && !supervised)
  const status = createStatusWriter(root, { pid: me.pid, startedAt: me.startedAt, supervised, machineId: id })
  let ipcSpecs = first
  const withExtras = (l: readonly ServerSpec[]) => (supervised && !envCredential ? [...l, ...extraSpecs(id, l)] : [...l])
  const specs = standalone ? first : withExtras(first)
  log(`serving ${specs.map((x) => x.url).join(', ')} as ${id} (pid ${me.pid}, generation ${me.generation}${supervised ? ', supervised' : ''})`)

  // Children a SIGKILLed predecessor left behind (and its watchdog could not stop) are stopped before any server can see this daemon.
  const reg = createSpawnRegistry(root, { bootId })
  let reapedSpawns: string[] = []
  try { reapedSpawns = await reapOrphans(reg, bootId, { log }); if (reapedSpawns.length) log(`stopped ${reapedSpawns.length} spawned process(es) left by a previous daemon`) } catch (e) { log(`orphan reconcile failed: ${(e as Error).message}`) }
  const spawnGuard = createGuard(reg, startWatchdog({ log }))

  const audit = createAudit(root)
  const hello = (): UcHelloRequest => {
    const s = loadSettings(root)
    return {
      label: hostname(), localRoot: s.localRoot, supervised, localToolPermission: effectivePermission(s), // its own level, not what a server asked: other computers may match it
      ...(s.localToolPermissionCeiling ? { localToolPermissionCeiling: s.localToolPermissionCeiling } : {}),
      capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true, ...(supervised && process.env.TABS_HOST_APP ? { app: true as const } : {}), ...(process.platform === 'darwin' ? { chrome: true as const, imsg: true as const, desktop: true as const } : {}) },
      platform: process.platform as Platform, bootId, caps: [CHUNKED_TRANSFER],
      ...(reapedSpawns.length ? { reapedSpawns } : {}),
    }
  }
  const mesh = createMesh({
    machineId: id, hello, getSettings: () => loadSettings(root), audit, log, executor: { spawnGuard, supervisor: createSupervisorHost(root, reg, log), ...(existsSync(join(root, 'server.json')) ? { linkOffer: makeLinkOffer(root, serverUrl) } : {}) },
    debug: (m) => { if (process.env.TABS_LOG_LEVEL?.toLowerCase() === 'debug') log(m) },
    ...(standalone ? {} : { needCredential: (url: string) => tellDesktop({ type: 'boathouse-daemon-need-credential', url }) }),
    onStatus: (url, st) => status.set(url, st),
    onFatal: () => { process.exit(3) }, // env credential: nobody here can mint another
  })
  mesh.sync(specs)

  // Desktop: the app sends the whole list again when a server is added or removed or a credential is re-minted.
  if (!standalone) onDesktopMessage((m) => {
    const d = m as DaemonServersIpcMessage
    if (d?.type === 'boathouse-daemon-servers' && Array.isArray(d.servers)) { ipcSpecs = specsFrom(d.servers); mesh.sync(withExtras(ipcSpecs)) }
  })
  // The network may have changed (the app saw wake/online, or an operator sent SIGUSR2): reconnect now.
  onDesktopMessage((m) => { if ((m as { type?: string } | null)?.type === 'boathouse-daemon-nudge') mesh.nudge() })
  if (process.platform !== 'win32') process.on('SIGUSR2', () => mesh.nudge())
  // A server joined with `tabs-daemon join` or handed over by the desktop (file changed) or SIGHUP picks up without a restart.
  const reload = () => { try { mesh.sync(standalone ? standaloneSpecs(id) : withExtras(ipcSpecs)) } catch (e) { log(`reload failed: ${(e as Error).message}`) } }
  const watching = standalone || (supervised && !envCredential)
  if (watching) {
    watchFile(serversFile(root), { interval: 2000 }, reload)
    process.on('SIGHUP', reload)
  }

  if (!envCredential) { setTimeout(touchTokens, 60_000).unref(); setInterval(touchTokens, TOUCH_TOKENS_MS).unref() }

  const quit = (why: string, code = 0) => {
    log(`exiting: ${why}`)
    status.flush()
    if (watching) unwatchFile(serversFile(root))
    mesh.detachAll() // coding sessions run under their own supervisors and keep going for the next daemon; everything else stops
    void mesh.close()
    setTimeout(() => process.exit(code), 300).unref()
  }
  let lastTick = Date.now()
  let net = netSignature()
  setInterval(() => {
    const now = Date.now()
    // Woke from sleep (the timer was frozen) or the network changed: reconnect now rather than wait for a stalled socket to time out.
    const nowNet = netSignature()
    if (now - lastTick > 3 * STATE_CHECK_MS || nowNet !== net) { log(nowNet !== net ? 'network changed; reconnecting' : 'woke from sleep; reconnecting'); mesh.nudge() }
    net = nowNet
    const why = exitReason({
      ownPid: process.pid, daemon: readDaemonState(root), supervised, supervisor: readSupervisor(root),
      startedAt: me.startedAt, inflight: mesh.inflight, now, lastTick,
    })
    lastTick = now
    if (why === 'superseded' && supervised && readDaemonState(root)?.standalone) quit('superseded by the standalone daemon (one daemon per computer); the desktop app will hand its servers over', YIELD_EXIT)
    else if (why) quit(why)
  }, STATE_CHECK_MS).unref()
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => quit(sig))
  setInterval(() => {}, 1 << 30) // the transports are not awaited here; keep the process alive
}

main().catch((e) => { console.error(`[daemon] fatal: ${(e as Error).message}`); process.exit(1) })
