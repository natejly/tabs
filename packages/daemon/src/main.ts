import '@tabs/protocol/envcompat' // first: later modules read env as they load
import { existsSync, readFileSync, unwatchFile, watchFile } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { CredentialIpcMessage, DaemonNeedCredentialMessage, DaemonServersIpcMessage, Platform, UcHelloRequest } from '@tabs/protocol'
import { CHUNKED_TRANSFER } from '@tabs/protocol'
import { leaveAppBundle } from '@tabs/protocol/dataroot'
import { resolveLoginPath } from '@tabs/protocol/loginpath'
import { deviceProof, ownServerProof, provenAddress, removedError } from '@tabs/protocol/proof'
import { createAudit } from './audit.js'
import { looksLikeDaemon } from './control.js'
import { endedServers } from './ended.js'
import { scrubProcessEnv } from './env.js'
import { machineId as readMachineId } from './machine-id.js'
import { makeLinkOffer, ownServer, ownServerUrls } from './linkoffer.js'
import { createMesh, specsFrom, type ServerSpec } from './mesh.js'
import { effectivePermission } from './permission.js'
import { LOCAL, appEntry, checkDevice, dropServers, learnMachine, listLostAt, loadServers, mayRunOn, mintCredential, sameServer, serveRules, serverKey, serversFile, serversFileError, tokenKey, type ServerEntry } from './servers.js'
import { createStatusWriter } from './status.js'
import { dataRoot, loadSettings } from './settings.js'
import { createGuard, createSpawnRegistry, reapOrphans } from './spawnreg.js'
import { createSupervisorHost, sweepRefused } from './supervisor.js'
import { startWatchdog } from './watchdog.js'
import { STATE_CHECK_MS, appOpen, claimDaemonState, exitReason, pidAlive, readDaemonState, readSupervisor, standaloneOwner } from './state.js'

/** Fresh per process: the server fails what the previous process held when this changes. */
const bootId = randomUUID()
const log = (m: string) => console.log(`[daemon ${new Date().toISOString()}] ${m}`)
const supervised = process.argv.includes('--supervised')
const serverUrl = process.env.TABS_SERVER_URL || `http://localhost:${process.env.PORT || 4000}`
const root = dataRoot(), ownFile = join(root, 'server.json')
const ownUrls = () => ownServerUrls(serverUrl, root) // where the server that server.json's owner token opens may be (it may have moved to another port since); it proves itself before it gets the token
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
async function initialServers(id: string): Promise<{ specs: ServerSpec[]; standalone: boolean; machineId: string; refused?: string[] }> {
  if (envCredential) return { specs: [{ url: serverUrl, credential: envCredential }], standalone: false, machineId: id }
  if (parentPort || (process.send && process.connected)) { // started by the desktop app (packaged utilityProcess, or dev child)
    const msg = await new Promise<CredentialIpcMessage | null>((res) => {
      const t = setTimeout(() => res(null), 10_000)
      const got = (m: unknown) => { if ((m as CredentialIpcMessage)?.type === 'boathouse-local-exec-credential') { clearTimeout(t); res(m as CredentialIpcMessage) } }
      if (parentPort) parentPort.once('message', (e) => got(e.data)); else process.on('message', got)
    })
    if (msg) return { specs: msg.servers ? specsFrom(msg.servers) : [{ url: serverUrl, credential: msg.credential }], standalone: false, machineId: msg.machineId, refused: msg.refused }
    log('no credential from the desktop app within 10 s; trying standalone mint')
  }
  const specs = standaloneSpecs(id)
  if (!specs.length) await sweepRefused(root, log).catch(() => {}) // what the owner said no to while no daemon ran
  if (!specs.length) throw new Error(`no credential: set TABS_UC_CREDENTIAL or start the server (missing ${ownFile})`)
  return { specs, standalone: true, machineId: id }
}

/** This box's own server (owner token in server.json: home) plus the joined servers (device token each). Re-read on every reload. */
function standaloneSpecs(id: string): ServerSpec[] {
  const specs: ServerSpec[] = []
  if (existsSync(ownFile)) {
    const [url, ...also] = ownUrls()
    specs.push({ url: url!, also, own: true, id: LOCAL, at: () => ownServer(root, ownUrls()), mint: (at) => mintCredential(at, (JSON.parse(readFileSync(ownFile, 'utf8')) as { token: string }).token, id) })
  }
  return [...specs, ...joinedSpecs(id, [])]
}

/** A server in daemon-servers.json: one pairing, at the address it was given at and what else is known of it. */
type Joined = ServerEntry & { key: string }
/**
 * The servers in daemon-servers.json, one spec per server: not one that `have` serves already. Two connections to one server would keep replacing each other's credential.
 * Joined in the terminal and again in the app, at one address with two tokens, is one server: it takes one pairing per computer, so only one of them still works. One token at two addresses is one pairing.
 */
function joinedSpecs(id: string, have: readonly ServerSpec[], skip: (e: ServerEntry) => boolean = () => false): ServerSpec[] {
  const out: Joined[][] = [], entry = appEntry(root)
  const all = loadServers(root).map((e): Joined => { const its = entry({ id: e.id, token: e.deviceToken })?.id ?? e.id; return { ...e, key: tokenKey(e.deviceToken), ...(its ? { id: its } : {}) } }).filter((e) => !skip(e) && !have.some((s) => sameServer(s, e)))
  for (const e of [...all.filter((x) => x.source !== 'desktop'), ...all.filter((x) => x.source === 'desktop')]) {
    const same = out.find((l) => l.some((x) => sameServer(x, e)) && !l.some((x) => x.id && e.id && x.id !== e.id)), twin = same?.find((x) => x.key === e.key)
    if (twin) { twin.also = [...(twin.also ?? []), ...addressesOf(e)]; twin.was = [...(twin.was ?? []), ...(e.was ?? [])] } else if (same) same.push(e); else out.push([e])
  }
  return out.map((l) => fileSpec(l, id))
}

/** A desktop-supervised daemon also serves servers listed in daemon-servers.json that the app did not send itself (entries the app handed over are in its own list already). */
const extraSpecs = (id: string, have: readonly ServerSpec[]): ServerSpec[] => joinedSpecs(id, have, (e) => e.source === 'desktop')

/** No server's other addresses hold one that is another's own: what is filed there is that one's. */
const apart = (l: readonly ServerSpec[]): ServerSpec[] => l.map((s) => {
  const free = (urls?: readonly string[]) => urls?.filter((u) => !l.some((x) => x !== s && serverKey(x.url) === serverKey(u)))
  return { ...s, also: free(s.also), was: free(s.was) }
})

const addressesOf = (e: ServerEntry): string[] => [e.url, ...(e.also ?? [])]
/** Tokens a server said no to while another pairing with it was left to try, and the entry last used per spec. */
const dead = new Set<string>(), using = new Map<string, ServerEntry>()

/** The daemon-servers.json entries for one server: minted with the device token it knows; a re-join (new token, same address) reconnects with the new one. */
function fileSpec(l: readonly Joined[], id: string): ServerSpec {
  const first = l[0]!, key = l.map((e) => e.key).join(' '), app = l.find((e) => e.id)?.id
  const others = (urls: string[]) => [...new Set(urls)].filter((u) => serverKey(u) !== serverKey(first.url))
  /** Each pairing's token only at its own addresses. */
  const pick = async (now?: string): Promise<string> => {
    if (l.length === 1) return provenAddress(addressesOf(first), first.deviceToken, now)
    const said = l.map((e) => addressesOf(e).map((u) => deviceProof(u, e.deviceToken)))
    for (const [i, e] of l.entries()) for (const [j, p] of said[i]!.entries()) if ((await p) === 'proved') { using.set(key, e); return addressesOf(e)[j]! }
    if ((await Promise.all(said.map((x) => Promise.all(x)))).every((x) => x.includes('revoked'))) throw removedError()
    const e = l.find((x) => !dead.has(x.deviceToken)) ?? first, had = using.get(key)
    using.set(key, e)
    if (had === e && now && serverKey(now) !== serverKey(e.url)) throw new Error('none of its addresses proved to be that server; its token was not sent')
    return e.url
  }
  return {
    url: first.url, also: others(l.flatMap(addressesOf)), was: others(l.flatMap((e) => e.was ?? [])), key, ...(app ? { id: app } : {}),
    at: async (now) => {
      const at = await pick(now)
      if (ownUrls().some((u) => serverKey(u) === serverKey(at)) && (await ownServerProof(at, root)) === 'proved') throw new Error(`this computer's own server answers at ${at} and is served as that`) // the box's own server wins: it is home there
      return at
    },
    mint: async (at) => {
      const e = [using.get(key), ...l].find((x) => x && addressesOf(x).some((u) => serverKey(u) === serverKey(at))) ?? first
      try { const got = await mintCredential(at, e.deviceToken, id); void learnMachine(root, e, at); return got } catch (err) {
        const { status } = err as { status?: number }
        if (status !== 401 && status !== 403) throw err
        dead.add(e.deviceToken)
        if (l.some((x) => !dead.has(x.deviceToken))) throw err // the next try uses the other pairing
        for (const x of l) dead.delete(x.deviceToken)
        const said = await Promise.all(l.map((x) => deviceProof(at, x.deviceToken)))
        throw said.includes('revoked') && !said.includes('proved') ? removedError({ status }) : err
      }
    },
  }
}

/** A device token idles out after 30 days unused, and the daemon uses it only to mint: touch each one now and then so a computer that stays connected stays paired. */
const TOUCH_TOKENS_MS = 12 * 3_600_000
function touchTokens(): void {
  for (const e of loadServers(root)) {
    void provenAddress(addressesOf(e), e.deviceToken).then((at) => { void learnMachine(root, e, at); return checkDevice(at, e.deviceToken) }, (x: { revoked?: boolean }) => ({ ok: false as const, status: x.revoked ? 401 : undefined })).then((r) => {
      if (!r.ok && (r.status === 401 || r.status === 403)) log(`[${e.url}] the server no longer accepts this computer's device token (HTTP ${r.status}); join again with a new code: tabs-daemon join ${e.url} <code>`)
    })
  }
}

/** Addresses of every interface: a change (Wi-Fi switch, Tailscale up/down, VPN) means sockets may be dead. */
const netSignature = (): string => Object.entries(networkInterfaces()).flatMap(([n, a]) => (a ?? []).filter((x) => !x.internal).map((x) => `${n}=${x.address}`)).sort().join(',')

/** Exit code the desktop reads as "a standalone daemon owns this computer: do not respawn". */
const YIELD_EXIT = 4

async function main() {
  let newer: ServerSpec[] | undefined, gotAt = Date.now(), refused = new Set<string>(), listed = () => {} // the app sends the whole list again when a server is added or removed or a credential is re-minted, maybe while this still starts
  onDesktopMessage((m) => {
    const d = m as DaemonServersIpcMessage
    if (d?.type === 'boathouse-daemon-servers' && Array.isArray(d.servers)) { newer = specsFrom(d.servers); gotAt = Date.now(); refused = new Set(d.refused ?? []); listed() }
  })
  const { specs: first, standalone, machineId: id, refused: atStart } = await initialServers(readMachineId(root))
  if (!newer) refused = new Set(atStart)
  const owner = supervised && !standalone ? standaloneOwner(root) : null
  if (owner) { // one daemon per computer: the headless service wins, the app hands its servers to it
    log(`yielding: a standalone daemon (pid ${owner.pid}) already serves this computer; this supervised one (pid ${process.pid}) exits and will not be respawned`)
    process.exit(YIELD_EXIT)
  }
  const before = readDaemonState(root)
  const me = claimDaemonState(root, process.pid, Date.now(), standalone && !supervised)
  const status = createStatusWriter(root, { pid: me.pid, startedAt: me.startedAt, supervised, machineId: id })
  const withExtras = (sent: readonly ServerSpec[]): ServerSpec[] => {
    if (!supervised || envCredential) return [...sent]
    const entry = appEntry(root), l = sent.map((s) => { const key = s.id && entry({ id: s.id })?.key; return key ? { ...s, key } : s })
    return [...l, ...extraSpecs(id, l)]
  }
  const wanted = () => apart(standalone ? standaloneSpecs(id) : withExtras(newer ?? first))
  log(`serving ${wanted().map((x) => x.url).join(', ')} as ${id} (pid ${me.pid}, generation ${me.generation}${supervised ? ', supervised' : ''})`)

  // A daemon this one takes over from (it sees that within STATE_CHECK_MS) may still start a session: its registry is read once it is gone, or that session would be missed and started again.
  if (before && before.pid !== process.pid && pidAlive(before.pid) && looksLikeDaemon(before.pid)) {
    log(`waiting for the daemon this one takes over from (pid ${before.pid})`)
    for (const end = Date.now() + STATE_CHECK_MS + 5000; Date.now() < end && pidAlive(before.pid);) await new Promise((r) => setTimeout(r, 100))
  }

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
      capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true, ...((supervised && process.env.TABS_HOST_APP) || appOpen(root) ? { app: true as const } : {}), ...(process.platform === 'darwin' ? { chrome: true as const, imsg: true as const, desktop: true as const } : {}) },
      platform: process.platform as Platform, bootId, caps: [CHUNKED_TRANSFER],
      ...(reapedSpawns.length ? { reapedSpawns } : {}),
    }
  }
  const entryOf = (bid: string) => (bid === LOCAL ? bid : appEntry(root)({ id: bid })?.id)
  const supervisor = createSupervisorHost(root, reg, log, entryOf)
  /** A coding session outlives its daemon: one of a server the owner said no to (or removed) while none ran is stopped here. */
  const sweep = (also?: (r: { bid?: string; srv: string }) => boolean) => {
    if (envCredential) return
    const may = mayRunOn(root, refused, serverUrl)
    void supervisor.sweep((r) => !also?.(r) && may(r)).catch((e) => log(`sweep failed: ${(e as Error).message}`))
  }
  const may = (s: ServerSpec, at: number) => serveRules(root, refused)({ ...(s.id ? { id: s.id } : {}), url: s.url, at, own: true })
  const mesh = createMesh({
    machineId: id, hello, getSettings: () => loadSettings(root), audit, log, executor: { spawnGuard, supervisor, linkOffer: async () => (existsSync(ownFile) ? makeLinkOffer(root, ownUrls())().catch((e) => { log(`link code: ${(e as Error).message}`); throw e }) : undefined) },
    debug: (m) => { if (process.env.TABS_LOG_LEVEL?.toLowerCase() === 'debug') log(m) },
    ...(standalone ? {} : { needCredential: (url: string) => tellDesktop({ type: 'boathouse-daemon-need-credential', url }) }),
    // The app leaves out a server it cannot get a credential from now. What is not in the service's own list is gone, unless the app lost its list and handed over an empty one.
    onlyAway: (s, at) => (s.own ? !standalone : (!standalone || (!!s.id && at <= listLostAt(root))) && may(s, at)),
    mayStill: may,
    known: (id) => !!entryOf(id),
    onRevoked: (s) => sweep((r) => (r.bid ? entryOf(r.bid) === s.id : [s.url, ...(s.also ?? []), ...(s.was ?? [])].some((u) => serverKey(u) === serverKey(r.srv)))),
    onStatus: (url, st) => status.set(url, st),
    onFatal: () => { process.exit(3) }, // env credential: nobody here can mint another
  })
  const sync = () => { mesh.sync(wanted(), standalone ? undefined : gotAt); sweep() }
  sync()
  if (!standalone) listed = sync
  // The network may have changed (the app saw wake/online, or an operator sent SIGUSR2): reconnect now.
  onDesktopMessage((m) => { if ((m as { type?: string } | null)?.type === 'boathouse-daemon-nudge') mesh.nudge() })
  if (process.platform !== 'win32') process.on('SIGUSR2', () => mesh.nudge())
  // A server joined with `tabs-daemon join` or handed over by the desktop (file changed) or SIGHUP picks up without a restart.
  const reload = () => {
    const bad = serversFileError(root)
    if (bad) return log(`${bad}; the servers it listed stay as they were`)
    try { sync() } catch (e) { log(`reload failed: ${(e as Error).message}`) }
  }
  const watching = standalone || (supervised && !envCredential)
  // This computer's own server may start for the first time after this did. Where it listens needs no watch: that is looked up on each ask. Its file being gone says nothing.
  if (standalone) watchFile(ownFile, { interval: 2000 }, (now) => { if (now.mtimeMs) reload() })
  if (watching) {
    watchFile(serversFile(root), { interval: 2000 }, reload)
    process.on('SIGHUP', reload)
  }

  if (!envCredential) { setTimeout(touchTokens, 60_000).unref(); setInterval(touchTokens, TOUCH_TOKENS_MS).unref() }

  const quit = (why: string, code = 0) => {
    log(`exiting: ${why}`)
    status.flush()
    if (watching) unwatchFile(serversFile(root))
    if (standalone) unwatchFile(ownFile)
    mesh.detachAll() // coding sessions run under their own supervisors and keep going for the next daemon; everything else stops
    void mesh.close()
    setTimeout(() => process.exit(code), 300).unref()
  }
  let asking = false
  /** One the owner took the access from runs nothing here either (ended.ts). The app's own servers are its care while it runs this. */
  const dropEnded = async () => {
    if (envCredential || asking || serversFileError(root)) return
    asking = true
    try {
      const gone = (await endedServers(root, ownUrls())).filter((e) => standalone || e.source !== 'desktop')
      if (!gone.length) return
      for (const e of gone) log(`[${e.url}] its access to this computer's server was ended, so it runs nothing here any more`)
      dropServers(root, new Set(gone.map((e) => e.deviceToken)))
      const was = refused
      refused = new Set([...was, ...gone.flatMap((e) => (e.id ? [e.id] : []))]) // the app's list still has it as allowed, and its sessions go by that
      reload()
      refused = was
    } catch { /* this computer's own server is not running: asked again */ } finally { asking = false }
  }
  void dropEnded()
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
    void dropEnded()
    if (why === 'superseded' && supervised && readDaemonState(root)?.standalone) quit('superseded by the standalone daemon (one daemon per computer); the desktop app will hand its servers over', YIELD_EXIT)
    else if (why) quit(why)
  }, STATE_CHECK_MS).unref()
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => quit(sig))
  setInterval(() => {}, 1 << 30) // the transports are not awaited here; keep the process alive
}

main().catch((e) => { console.error(`[daemon] fatal: ${(e as Error).message}`); process.exit(1) })
