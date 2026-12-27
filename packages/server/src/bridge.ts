import crypto from 'node:crypto'
import { setMachineLoad } from './machineload.js'
import { Hono } from 'hono'
import { clientKey } from './auth.js'
import { streamSSE } from 'hono/streaming'
import { UC_HEARTBEAT_MS } from '@tabs/protocol'
import type { Agent, AuthorizedBy, CommandsSetting, Machine, PermissionLevel, Platform, RequestFrame, ResponseFrame, UcHelloRequest, UcSubmitRequest, UcWatchEvent } from '@tabs/protocol'
import { resolveCommands, type Resolved } from './bridgePermission.js'
import { cloudOf, resolvePlacement, type PlaceOut, type RunMode } from './bridgePlacement.js'
import { Coll, kvGet, kvSet, type DB } from './db.js'
import type { Hub } from './events.js'
import { uid } from './util.js'
import { readFileVia, uploadFileVia, type TransferOpts, type UploadSource } from './bridge-transfer.js'

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const ONLINE_WINDOW_MS = 30_000 // H8: online = watch stream open or polled within this window
const PICKUP_MS = 30_000 // H8: a request the daemon has not picked up by then fails
const CRED_TTL_MS = 12 * 3600_000 // H11: sliding, renewed by each authenticated hello/poll
const CRED_MAX_MS = 30 * 24 * 3600_000 // absolute cap since mint: a stolen credential cannot be kept alive forever by polling
const WATCH_LIVENESS_MS = 35_000 // an open watch stream only counts while the daemon also polls (its safety poll is 15 s): a write to a dead socket is not liveness
const CTL_TTL_MS = 2 * 60_000 // stdin/ack/resize/eof frames older than this are stale; kill and cancel never expire
const MAX_QUEUE = 2000
const POLL_BYTES = 4 * 1024 * 1024 // one poll response stays under this (always at least one frame)
const RECONCILE_GRACE_MS = 10_000
export const HELPER_RESTARTED = "The computer's Tabs helper restarted"
export const SPAWN_REAPED = "The computer's Tabs helper restarted, the process was stopped"

const REDELIVER_MS = 30_000
export const OFFLINE_MESSAGE = 'Your computer is offline or not responding'
/** The daemon took the request but did not answer in time (same message as offline, so callers that show it are unchanged). */
export class BridgeTimeoutError extends Error {
  constructor() { super(OFFLINE_MESSAGE) }
}

/** The target computer is not connected. Typed so callers (the coding-session runner) can wait for it instead of counting a crash; the SDK wraps messages, so `isMachineOfflineText` also matches by wording. */
export class MachineOfflineError extends Error {
  readonly code = 'MACHINE_OFFLINE'
  constructor(readonly machineId: string | undefined, readonly label: string) { super(`${label} is offline or not responding`) }
}
export const isMachineOfflineText = (t: string): boolean => /is offline or not responding/.test(t) || t.includes(OFFLINE_MESSAGE)

export interface BridgeOpts {
  /** H7: refuse requests while the kill switch is on. */
  halted?: () => boolean
  audit?: (kind: string, agentId: string | undefined, data: Record<string, unknown>) => void
  /** Overridable for tests. */
  pickupMs?: number
  onlineMs?: number
  /** How often watchOffline re-checks a machine (ms). */
  offlineCheckMs?: number
  ctlTtlMs?: number
  maxQueue?: number
  pollBytes?: number
  /** How long a started spawn may be missing from a hello's liveSpawns before it is failed (its exit frame may be in flight). */
  reconcileGraceMs?: number
}

/** A daemon that did not advertise `spawn` (an old one) cannot run a coding session. */
export const SPAWN_UNSUPPORTED = "This computer's Tabs helper is too old to run coding sessions. Update it."
export const machineCanSpawn = (m: Pick<Machine, 'capabilities'>): boolean => m.capabilities?.spawn === true

interface Pending {
  id: string
  frame: RequestFrame
  enqueuedAtMs: number
  deliveredAt?: number
  bytes: number
}
/** A computer's label goes into the model's prompt and the owner's lists: no control characters or angle brackets, bounded. */
export const cleanLabel = (s: string, fallback = 'computer'): string => (s.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || fallback)

/** A request someone is waiting on. */
interface Req { machineId: string; type: string; frame: RequestFrame; started: boolean; /** A process that outlives its link (replay): stdin waits for the computer instead of expiring. */ keep?: true; missing?: ReturnType<typeof setTimeout> }
const isTerminal = (f: ResponseFrame) => f.type !== 'client' && !(f.type === 'control' && (f.event === 'started' || f.event === 'drain' || f.event === 'attached'))

/**
 * Server side of the user-computer bridge. The daemon only dials out: it holds a watch SSE, polls for
 * request frames and submits response frames. Queues are in memory (a restart drops in-flight host calls,
 * whose tool calls die with the process anyway). ponytail: one queue per machine, no persistence.
 */
export class Bridge {
  readonly machines: Coll<Machine>
  private queues = new Map<string, Pending[]>()
  private waiting = new Map<string, (f: ResponseFrame) => void>() // requestId -> handler
  private reqs = new Map<string, Req>() // requestId -> what is asked of which machine
  private liveSeen = new Map<string, Set<string>>() // machineId -> spawns its daemon last reported running
  private watchers = new Map<string, Set<(e: UcWatchEvent) => void>>()
  private streams = new Map<string, Set<() => void>>() // open /uc/watch streams, ended on revoke

  constructor(private db: DB, private hub: Hub, private opts: BridgeOpts = {}) {
    this.machines = new Coll<Machine>(db, 'machines', 'machineId')
  }

  // ---- credentials ----
  /** `home`: minted by the owner on the Mac itself. Kept beside the credential row, so only a credential can make a machine the home one. */
  mintCredential(machineId: string, label: string, home = false): string {
    const credential = crypto.randomBytes(32).toString('hex')
    this.db
      .prepare(
        `INSERT INTO credentials(machine_id,hash,label,created_at) VALUES(?,?,?,?)
         ON CONFLICT(machine_id) DO UPDATE SET hash=excluded.hash, label=excluded.label, created_at=excluded.created_at`,
      )
      .run(machineId, sha(credential), cleanLabel(label, machineId.slice(0, 8)), Date.now())
    kvSet(this.db, `bridge_cred_born:${machineId}`, String(Date.now()))
    if (home) kvSet(this.db, `bridge_home:${machineId}`, '1')
    else {
      this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_home:${machineId}`)
      const m = this.machines.get(machineId) // the row keeps `home` until the next hello otherwise
      if (m?.home) this.machines.put({ ...m, home: undefined })
    }
    this.opts.audit?.('credential_mint', undefined, { machineId, label: cleanLabel(label, machineId.slice(0, 8)) }) // never the credential itself
    return credential
  }
  verify(credential: string, machineId: string): boolean {
    const r = this.db.prepare('SELECT hash, created_at FROM credentials WHERE machine_id=?').get(machineId) as { hash: string; created_at: number } | undefined
    if (!r || Date.now() - r.created_at > CRED_TTL_MS) return false
    const born = Number(kvGet(this.db, `bridge_cred_born:${machineId}`)) || r.created_at
    if (Date.now() - born > CRED_MAX_MS) return false
    const a = Buffer.from(r.hash), b = Buffer.from(sha(credential))
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  /** An authenticated hello/poll: push the credential's expiry out (at most once a minute: no write per poll). */
  slideCredential(machineId: string): void {
    const r = this.db.prepare('SELECT created_at FROM credentials WHERE machine_id=?').get(machineId) as { created_at: number } | undefined
    if (!r || Date.now() - r.created_at < 60_000) return
    if (kvGet(this.db, `bridge_cred_born:${machineId}`) === undefined) kvSet(this.db, `bridge_cred_born:${machineId}`, String(r.created_at)) // a pre-sliding credential: its mint time is the cap's start
    this.db.prepare('UPDATE credentials SET created_at=? WHERE machine_id=?').run(Date.now(), machineId)
  }

  /** A machine this server already knows by id: it said hello or holds a credential. */
  known(machineId: string): boolean {
    return !!this.machines.get(machineId) || !!this.db.prepare('SELECT 1 FROM credentials WHERE machine_id=?').get(machineId)
  }

  /** When this machine got the credential it has now, if any. */
  credentialSince(machineId: string): number | undefined {
    const r = this.db.prepare('SELECT created_at FROM credentials WHERE machine_id=?').get(machineId) as { created_at: number } | undefined
    return r && (Number(kvGet(this.db, `bridge_cred_born:${machineId}`)) || r.created_at)
  }

  /** The home computer: its machine row says so, or its credential was minted as home (the row may not exist yet). */
  isHome(machineId: string): boolean {
    return this.machines.get(machineId)?.home === true || kvGet(this.db, `bridge_home:${machineId}`) === '1'
  }

  revokeCredential(machineId: string): void {
    this.db.prepare('DELETE FROM credentials WHERE machine_id=?').run(machineId)
    this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_home:${machineId}`)
    this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_secrets:${machineId}`) // a re-paired machine starts untrusted
    this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_commands:${machineId}`) // and back on the default level
    const m = this.machines.get(machineId)
    if (m?.secrets) this.machines.put({ ...m, secrets: undefined })
    this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_cred_born:${machineId}`)
    for (const close of [...(this.streams.get(machineId) ?? [])]) close()
  }
  /** Forget a computer that is offline (a reinstall made a new id; the old row would stay forever): credential, row, name, queues. False when it is online or the home computer. */
  removeMachine(machineId: string): boolean {
    const m = this.machines.get(machineId)
    if (m?.home || this.isHome(machineId) || (m && this.isConnected(m))) return false
    this.revokeCredential(machineId)
    this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_name:${machineId}`)
    this.machines.del(machineId)
    this.queues.delete(machineId)
    this.liveSeen.delete(machineId)
    this.submitted.delete(machineId)
    for (const [rid, r] of [...this.reqs]) if (r.machineId === machineId) this.waiting.get(rid)?.({ type: 'refused', requestId: rid, reason: 'That computer was removed' })
    this.opts.audit?.('machine_removed', undefined, { machineId })
    return true
  }
  /** Run `close` when this machine's credential is revoked; returns the unregister fn. */
  onRevoke(machineId: string, close: () => void): () => void {
    const set = this.streams.get(machineId) ?? this.streams.set(machineId, new Set()).get(machineId)!
    set.add(close)
    return () => void set.delete(close)
  }

  // ---- machines ----
  hello(machineId: string, h: UcHelloRequest, home = kvGet(this.db, `bridge_home:${machineId}`) === '1'): Machine {
    const prev = this.machines.get(machineId)
    const raw = h.label || (this.db.prepare('SELECT label FROM credentials WHERE machine_id=?').get(machineId) as { label: string } | undefined)?.label || machineId
    let hostLabel = cleanLabel(raw, machineId.slice(0, 8))
    // Two computers may not share a label (the model picks by name): the later one gets its id appended.
    if (this.listMachines().some((x) => x.machineId !== machineId && (x.label.toLowerCase() === hostLabel.toLowerCase() || x.hostLabel?.toLowerCase() === hostLabel.toLowerCase()))) hostLabel = `${hostLabel} (${machineId.slice(0, 4)})`
    const m: Machine = {
      machineId, label: this.nameOf(machineId) ?? hostLabel, hostLabel, localRoot: h.localRoot, supervised: !!h.supervised,
      lastSeen: Date.now(), localToolPermission: h.localToolPermission, platform: h.platform ?? 'darwin', // an old daemon without it is a Mac
      ...(home ? { home: true } : {}),
      ...(h.bootId ? { bootId: h.bootId } : {}),
      ...(h.caps ? { caps: [...h.caps] } : {}), // an old daemon sends none: single-frame transfers
      ...(h.capabilities ? { capabilities: { ...h.capabilities } } : {}),
      ...(h.localToolPermissionCeiling ? { localToolPermissionCeiling: h.localToolPermissionCeiling } : {}),
      ...(kvGet(this.db, `bridge_secrets:${machineId}`) === '1' ? { secrets: true } : {}),
    }
    this.machines.put(m)
    this.reconcile(machineId, prev?.bootId, h)
    const out = { ...m, online: true }
    this.hub.publish('machine', out)
    this.pushConfigs() // a machine that matches this one may now follow a different level
    return out
  }
  /**
   * Make the server's idea of what runs on a machine agree with the daemon's. A new bootId means the old daemon process is gone:
   * every request it had acked (a spawn, a half-run exec) is dead, so its waiter gets a refusal instead of hanging. liveSpawns
   * lets both sides settle: processes nobody waits for any more are killed, and a started spawn the daemon no longer has is failed.
   */
  private reconcile(machineId: string, prevBoot: string | undefined, h: UcHelloRequest): void {
    const live = h.liveSpawns ? new Set(h.liveSpawns) : undefined
    if (live) this.liveSeen.set(machineId, live); else this.liveSeen.delete(machineId)
    const restarted = !!h.bootId && !!prevBoot && prevBoot !== h.bootId
    const reaped = new Set(h.reapedSpawns ?? []) // killed by the daemon at boot: nothing to wait out
    for (const [rid, r] of [...this.reqs]) {
      if (r.machineId !== machineId) continue
      if (reaped.has(rid)) { this.waiting.get(rid)?.({ type: 'refused', requestId: rid, reason: SPAWN_REAPED }); continue }
      if (restarted && this.acked(r) && !live?.has(rid)) { this.waiting.get(rid)?.({ type: 'refused', requestId: rid, reason: HELPER_RESTARTED }); continue }
      if (live && r.type === 'spawn' && r.started && !live.has(rid) && !r.missing) {
        // its exit frame may still be on the way: judge by the daemon's latest report after a grace period
        r.missing = setTimeout(() => {
          r.missing = undefined
          if (this.reqs.get(rid) === r && !this.liveSeen.get(machineId)?.has(rid)) this.waiting.get(rid)?.({ type: 'refused', requestId: rid, reason: HELPER_RESTARTED })
        }, this.opts.reconcileGraceMs ?? RECONCILE_GRACE_MS)
        r.missing.unref?.()
      }
    }
    if (live) {
      const wanted = this.wantedSpawns(machineId)
      for (const id of live) if (!wanted.has(id)) this.killSpawn(machineId, id)
    }
  }
  private acked(r: Req): boolean {
    return !(this.queues.get(r.machineId) ?? []).some((p) => p.frame === r.frame)
  }
  /** Spawn requests someone is still waiting on for this machine. */
  wantedSpawns(machineId: string): Set<string> {
    const out = new Set<string>(this.held.get(machineId))
    for (const [rid, r] of this.reqs) if (r.machineId === machineId && r.type === 'spawn') out.add(rid)
    return out
  }
  /** Spawns a restarted server still means to take over (the coding-session runner knows them from its records): a hello that lists them does not get them killed. */
  private held = new Map<string, Set<string>>()
  holdSpawn(machineId: string, rid: string): void { (this.held.get(machineId) ?? this.held.set(machineId, new Set()).get(machineId)!).add(rid) }
  releaseSpawn(machineId: string, rid: string): void { this.held.get(machineId)?.delete(rid) }
  /** What this machine's daemon last said it runs (undefined: it did not say, an old daemon). */
  liveSpawnsOf(machineId: string): ReadonlySet<string> | undefined { return this.liveSeen.get(machineId) }
  /** Stop a spawn this server does not (or no longer) drive. Delivered whenever the machine is next connected. */
  stopSpawn(machineId: string, rid: string): void { this.killSpawn(machineId, rid) }
  /** Tell a daemon to kill a spawn nobody wants; delivered whenever it is next connected (kill frames never expire). */
  private killSpawn(machineId: string, spawnId: string): void {
    if ((this.queues.get(machineId) ?? []).some((p) => p.frame.type === 'spawn_ctl' && p.frame.op === 'kill' && p.frame.spawnId === spawnId)) return
    this.enqueue(machineId, { type: 'spawn_ctl', requestId: uid(), spawnId, op: 'kill', signal: 'SIGKILL' })
  }
  /** The owner's name for a machine, if any. Survives hello, revoke and re-pairing (a name is not a grant). */
  nameOf(machineId: string): string | undefined {
    return kvGet(this.db, `bridge_name:${machineId}`) || undefined
  }
  /** Rename a machine; blank or null goes back to what it calls itself. */
  setName(machineId: string, name: string | null): string | undefined {
    const n = name?.trim().slice(0, 60) || undefined
    if (n) kvSet(this.db, `bridge_name:${machineId}`, n)
    else this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_name:${machineId}`)
    const m = this.machines.get(machineId)
    if (m) {
      this.machines.put({ ...m, label: n ?? m.hostLabel ?? m.label })
      this.hub.publish('machine', { ...this.machines.get(machineId)!, online: this.isConnected(m) })
    }
    this.opts.audit?.('machine_renamed', undefined, { machineId, name: n ?? null })
    this.pushConfigs() // the daemon names itself in its refusals
    return n
  }

  // ---- commands permission (the level the owner picks per computer; the daemon applies it) ----
  /** The owner's stored pick for a machine; undefined = the default (`match` on home, `own` elsewhere). */
  commandsOf(machineId: string): CommandsSetting | undefined {
    const v = kvGet(this.db, `bridge_commands:${machineId}`)
    return v === 'ask' || v === 'always' || v === 'never' || v === 'match' || v === 'own' ? v : undefined
  }
  /** Store the pick (null = back to the default), audit it, and tell every connected daemon its level now. */
  setCommands(machineId: string, setting: CommandsSetting | null): void {
    const before = this.commandsOf(machineId)
    if (setting) kvSet(this.db, `bridge_commands:${machineId}`, setting)
    else this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_commands:${machineId}`)
    this.opts.audit?.('machine_commands', undefined, { machineId, from: before ?? null, to: setting })
    this.pushConfigs()
  }
  /** Resolved level for a machine: the pick, what `match` follows, and the computer's own ceiling. */
  resolveCommands(m: Machine): Resolved {
    return resolveCommands(m, this.listMachines(), (id) => this.commandsOf(id), (x) => this.isConnected(x))
  }
  /** What the server asks this daemon to apply (null = its own setting). */
  askedLevel(machineId: string): PermissionLevel | null {
    const m = this.machines.get(machineId)
    return m ? this.resolveCommands({ ...m, platform: m.platform ?? 'darwin' }).asked : null
  }
  /** The level that governs calls to `m` right now: what is asked, else its own, never above its own ceiling. The daemon decides the same way. */
  appliedLevel(m: Machine): PermissionLevel {
    return this.resolveCommands(m).level
  }
  private pushConfigs(): void {
    for (const [id, set] of this.watchers) {
      const permission = this.askedLevel(id), name = this.machines.get(id)?.label
      for (const w of set) w({ type: 'config', permission, ...(name ? { name } : {}) })
    }
  }
  /** The owner's per-machine switch for receiving secrets. Survives hello; cleared by revoke and re-pairing. */
  setSecrets(machineId: string, on: boolean): void {
    if (on) kvSet(this.db, `bridge_secrets:${machineId}`, '1')
    else this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_secrets:${machineId}`)
    const m = this.machines.get(machineId)
    if (m) this.machines.put({ ...m, secrets: on ? true : undefined })
    this.opts.audit?.('machine_secrets', undefined, { machineId, on })
  }
  /** The stored switch, for a machine that has not said hello yet. */
  secretsOn(machineId: string): boolean {
    return kvGet(this.db, `bridge_secrets:${machineId}`) === '1'
  }
  /** Home always may; any other machine only when the owner turned it on. */
  canReceiveSecrets(m: Machine): boolean {
    return m.home === true || m.secrets === true
  }
  touch(machineId: string): void {
    const m = this.machines.get(machineId)
    if (m) this.machines.put({ ...m, lastSeen: Date.now() })
  }
  private isConnected(m: Machine): boolean {
    // an open stream is not enough (it can be half-open): the daemon's polls (every 15 s) must keep lastSeen fresh
    const watched = (this.watchers.get(m.machineId)?.size ?? 0) > 0
    return Date.now() - m.lastSeen < (this.opts.onlineMs ?? (watched ? WATCH_LIVENESS_MS : ONLINE_WINDOW_MS))
  }
  /** Machines with `online` computed (H8). */
  listMachines(): Machine[] {
    return this.machines.list().map((m) => ({ ...m, platform: m.platform ?? 'darwin', online: this.isConnected(m) }))
  }
  /** Is this computer connected right now? */
  isOnline(machineId: string): boolean {
    const m = this.machines.get(machineId)
    return !!m && this.isConnected(m)
  }
  /** Run `cb` once, the next time this computer says hello (it came back online). Returns the unregister fn. */
  onOnline(machineId: string, cb: () => void): () => void {
    const off = this.hub.subscribe((ch, p) => {
      if (ch === 'machine' && (p as Machine).machineId === machineId && (p as { online?: boolean }).online) { off(); cb() }
    })
    return off
  }
  /** `preferred` if connected, else the connected home machine, else the most recently seen connected one. */
  connectedMachine(preferred?: string): Machine | undefined {
    const up = this.machines.list().filter((m) => this.isConnected(m)).sort((a, b) => b.lastSeen - a.lastSeen)
    return up.find((m) => m.machineId === preferred) ?? up.find((m) => m.home) ?? up[0]
  }
  /**
   * A connected machine that can do `need`, in the order preferred, home, most recently seen. A machine whose
   * daemon advertised nothing (old daemon) matches a capability only when it is a Mac, as before capabilities existed.
   */
  machineFor(need: { platform?: Platform; capability?: string }, preferred?: string): Machine | undefined {
    const ok = (m: Machine) =>
      (!need.platform || (m.platform ?? 'darwin') === need.platform) &&
      (!need.capability || (m.capabilities ? m.capabilities[need.capability] === true : (m.platform ?? 'darwin') === 'darwin'))
    const up = this.machines.list().filter((m) => this.isConnected(m) && ok(m)).sort((a, b) => b.lastSeen - a.lastSeen)
    return up.find((m) => m.machineId === preferred) ?? up.find((m) => m.home) ?? up[0]
  }
  // ---- where the owner is (the "local" computer) ----
  private clients = new Map<string, string>() // agentId -> machine id of the client that last sent the owner's message
  /** An owner message arrived from the client on `machineId` (undefined = a client with no computer of its own, such as a phone). */
  noteClient(agentId: string, machineId: string | undefined): void {
    if (machineId) this.clients.set(agentId, machineId)
    else this.clients.delete(agentId)
  }
  /** The connected computer with a Tabs app open that was seen last. */
  lastApp(): Machine | undefined {
    const apps = this.listMachines().filter((m) => m.online && m.capabilities?.app === true)
    const kept = apps.find((m) => m.machineId === this.appPick) // lastSeen moves on every poll: keep the pick while it stays connected, so two app computers do not flip
    const pick = kept ?? apps.sort((a, b) => b.lastSeen - a.lastSeen || a.machineId.localeCompare(b.machineId))[0]
    this.appPick = pick?.machineId
    return pick
  }
  private appPick?: string
  /**
   * The owner's local computer for a turn: the computer their client runs on, else the one with a Tabs app open that was seen last.
   * Unattended runs (a routine, a heartbeat, a worker) have none: nobody is using Tabs for them.
   */
  localMachine(agentId: string, interactive: boolean): Machine | undefined {
    if (!interactive) return undefined
    const own = this.clients.get(agentId)
    const m = own ? this.listMachines().find((x) => x.machineId === own && x.online) : undefined
    return m ?? this.lastApp()
  }
  /** The cloud computer: the server's own when it is connected, else another that is not the local one. */
  cloudMachine(local?: Machine): Machine | undefined {
    return cloudOf(this.listMachines(), local)
  }
  /** Is this computer one that may be named by `ref` (its owner-given name, host name or id)? Only paired, connected computers count. Throws a plain error that lists what is there. */
  named(ref: string): Machine {
    const want = ref.trim().toLowerCase()
    const all = this.listMachines().filter((m) => m.platform !== 'ios' && this.known(m.machineId))
    const m = all.find((x) => x.machineId === ref) ?? all.find((x) => x.label.toLowerCase() === want || x.hostLabel?.toLowerCase() === want)
    const list = (xs: Machine[]) => (xs.length ? xs.map((x) => `"${x.label}"`).join(', ') : 'none')
    if (!m) throw new Error(`No paired computer is called "${ref}". Connected computers: ${list(all.filter((x) => x.online))}.`)
    if (!m.online) throw new Error(`"${m.label}" is offline. Connected computers: ${list(all.filter((x) => x.online))}.`)
    return m
  }
  /**
   * Where an agent's host tools run. See `resolvePlacement`: the model's own pick, a local-only need, the owner's pinned machine (`agentBox`), their Cloud/Local choice, else Auto = cloud.
   * An offline wish falls back and says which one it skipped. `interactive` is whether the owner started this turn.
   */
  resolveBox(agent: Agent, settings: { agentBox: string | null; runOn?: RunMode }, o: { interactive?: boolean; explicit?: string; needsLocal?: string; secrets?: boolean } = {}): (PlaceOut & { machine: Machine }) | undefined {
    const machines = this.listMachines()
    const local = this.localMachine(agent.id, o.interactive ?? true)
    return resolvePlacement({
      machines, explicit: o.explicit, pinned: agent.agentBox ?? settings.agentBox, mode: agent.runOn ?? settings.runOn ?? 'auto', local, lastApp: this.lastApp(),
      needsLocal: o.needsLocal, secrets: !!o.secrets, canSecrets: (m) => this.canReceiveSecrets(m),
    })
  }

  // ---- daemon-facing ----
  pending(machineId: string): number {
    const now = Date.now()
    return (this.queues.get(machineId) ?? []).filter((p) => !p.deliveredAt || now - p.deliveredAt > REDELIVER_MS).length
  }
  watch(machineId: string, fn: (e: UcWatchEvent) => void): () => void {
    const set = this.watchers.get(machineId) ?? new Set()
    set.add(fn)
    this.watchers.set(machineId, set)
    this.touch(machineId)
    return () => {
      set.delete(fn)
      this.touch(machineId)
    }
  }
  poll(machineId: string, ackIds: string[], limit: number): { id: string; frame: RequestFrame; enqueuedAtMs: number }[] {
    this.touch(machineId)
    const now = Date.now()
    const ttl = this.opts.ctlTtlMs ?? CTL_TTL_MS
    const q = (this.queues.get(machineId) ?? []).filter((p) => !ackIds.includes(p.id) && !this.stale(p, now, ttl))
    this.queues.set(machineId, q)
    const out: Pending[] = []
    let bytes = 0
    for (const p of q) {
      if (p.deliveredAt && now - p.deliveredAt <= REDELIVER_MS) continue
      if (out.length >= Math.max(1, limit) || (out.length && bytes + p.bytes > (this.opts.pollBytes ?? POLL_BYTES))) break
      out.push(p); bytes += p.bytes
    }
    for (const p of out) p.deliveredAt = now
    return out.map(({ id, frame, enqueuedAtMs }) => ({ id, frame, enqueuedAtMs }))
  }
  /** A control frame nobody needs: too old, or for a spawn that is over (kill and cancel always stay). */
  private stale(p: Pending, now: number, ttl: number): boolean {
    const f = p.frame
    if (f.type !== 'spawn_ctl' || f.op === 'kill') return false
    const r = this.reqs.get(f.spawnId)
    if (!r) return true
    if (r.keep && (f.op === 'stdin' || f.op === 'eof' || f.op === 'attach' || f.op === 'commit')) return false // the owner's words wait for the computer, however long it is away
    return now - p.enqueuedAtMs > ttl
  }
  submit(machineId: string, frames: ResponseFrame[], from?: { stream: string; seq: number }): void {
    this.touch(machineId)
    let skip = 0
    if (from) { // a resend after a daemon-side timeout repeats frames that may have landed: deliver each seq once
      const hw = this.submitted.get(machineId)
      if (hw?.stream === from.stream) skip = Math.max(0, hw.next - from.seq)
      this.submitted.set(machineId, { stream: from.stream, next: Math.max(from.seq + frames.length, hw?.stream === from.stream ? hw.next : 0) })
    }
    for (const f of frames.slice(skip)) if (this.reqs.get(f.requestId)?.machineId === machineId) this.waiting.get(f.requestId)?.(f) // a frame answers only a request sent to this machine
  }
  private submitted = new Map<string, { stream: string; next: number }>()

  // ---- file transfer (chunked when the daemon says it can, else one frame) ----
  /** Read a whole file from a computer. Same result either way; chunked + resumable when the daemon advertises `chunked-transfer-v1`. */
  readFile(machineId: string | undefined, path: string, authorizedBy: AuthorizedBy, o: TransferOpts = {}): Promise<Buffer> {
    return readFileVia(this, machineId, path, authorizedBy, o)
  }
  /** Write a whole file to a computer (of any size when it can take chunks); resolves with the daemon's `file` result. */
  uploadFile(machineId: string | undefined, path: string, content: UploadSource, authorizedBy: AuthorizedBy, o: TransferOpts = {}): Promise<ResponseFrame> {
    return uploadFileVia(this, machineId, path, content, authorizedBy, o)
  }

  // ---- tool-facing ----
  /**
   * Queue `frame` for the connected machine and resolve with its terminal response frame
   * (control exit, file, file_error or refused). Every frame, including streamed output, goes to `onFrame`.
   */
  request(
    frame: RequestFrame,
    o: { onFrame?: (f: ResponseFrame) => void; signal?: AbortSignal; timeoutMs: number; /** Run on this machine; offline = reject (the caller decides on a fallback). */ machineId?: string; /** `frame` is an `attach` to a spawn the daemon already runs (a restarted server taking it over): tracked as that spawn, so reconcile treats it as wanted. */ adopt?: true },
  ): Promise<ResponseFrame> {
    if (this.opts.halted?.()) return Promise.reject(new Error('Tabs is stopped. Resume in Settings.'))
    const machine = this.connectedMachine(o.machineId)
    if (o.machineId && machine?.machineId !== o.machineId) return Promise.reject(new MachineOfflineError(o.machineId, this.machines.get(o.machineId)?.label ?? 'That computer'))
    if (!machine)
      return Promise.reject(new Error(this.machines.list().length ? OFFLINE_MESSAGE : 'No computer is connected. Open the desktop app.'))
    const rid = 'requestId' in frame ? frame.requestId : uid()
    const audit = (kind: string, extra: Record<string, unknown> = {}) =>
      this.opts.audit?.(kind, undefined, { machineId: machine.machineId, requestId: rid, type: frame.type, ...extra })
    audit('bridge_request', frame.type === 'spawn' ? { command: frame.command.split('/').pop(), cwd: frame.cwd } : frame.type === 'spawn_ctl' ? { op: frame.op, spawnId: frame.spawnId } : frame.type === 'upload' ? { path: frame.path } : frame.type === 'upload_chunk' ? { path: frame.path, offset: frame.offset, total: frame.total } : frame.type === 'imsg' || frame.type === 'desktop' ? { op: frame.op } : { ...frame, contentBase64: undefined }) // imsg args hold message text and handles: never logged
    return new Promise((resolve, reject) => {
      const done = (fn: () => void) => {
        clearTimeout(timer)
        clearTimeout(pickupTimer)
        this.waiting.delete(rid)
        const r = this.reqs.get(rid)
        if (r) { clearTimeout(r.missing); this.reqs.delete(rid) }
        const q = this.queues.get(machine.machineId)
        if (q) this.queues.set(machine.machineId, q.filter((p) => p.frame !== frame || p.deliveredAt !== undefined)) // never picked up: it must not run later
        o.signal?.removeEventListener('abort', onAbort)
        fn()
      }
      const cancel = () => { if (!o.adopt) this.enqueue(machine.machineId, { type: 'cancel', requestId: rid }) } // an attach only listens: giving it up must not stop the process
      const onAbort = () => {
        cancel()
        done(() => reject(new Error('Cancelled')))
      }
      const timer = setTimeout(() => {
        cancel()
        audit('bridge_expired', { reason: 'timeout', timeoutMs: o.timeoutMs })
        done(() => reject(new BridgeTimeoutError()))
      }, o.timeoutMs)
      // H8: the daemon never picked it up -> drop it from the queue and fail fast.
      const pickupTimer = setTimeout(() => {
        const q = this.queues.get(machine.machineId) ?? []
        const p = q.find((x) => x.frame === frame)
        if (!p || p.deliveredAt) return
        this.queues.set(machine.machineId, q.filter((x) => x !== p))
        audit('bridge_expired', { reason: 'not picked up' })
        done(() => reject(new Error(OFFLINE_MESSAGE)))
      }, this.opts.pickupMs ?? PICKUP_MS)
      const req: Req = { machineId: machine.machineId, type: o.adopt ? 'spawn' : frame.type, frame, started: false, ...(o.adopt || (frame.type === 'spawn' && frame.replay) ? { keep: true as const } : {}) }
      this.reqs.set(rid, req)
      this.waiting.set(rid, (f) => {
        if (f.type === 'control' && (f.event === 'started' || f.event === 'attached')) req.started = true
        o.onFrame?.(f)
        if (isTerminal(f)) done(() => resolve(f))
      })
      if (o.signal?.aborted) return onAbort()
      o.signal?.addEventListener('abort', onAbort, { once: true })
      this.enqueue(machine.machineId, frame)
    })
  }

  /** Queue a frame whose answer nobody waits for (a spawn_ctl). Refused while halted; a machine that is not connected drops it (its stream is failed by watchOffline). */
  send(machineId: string, frame: RequestFrame): void {
    if (this.opts.halted?.()) return
    this.enqueue(machineId, frame)
  }

  /** Run `cb` once when the machine stops being connected (never for a machine already offline: the caller's request would have failed). Returns the unregister fn. ponytail: one timer per watcher, a shared one if there are hundreds. */
  watchOffline(machineId: string, cb: () => void): () => void {
    const timer = setInterval(() => {
      const m = this.machines.get(machineId)
      if (!m || !this.isConnected(m)) { off(); cb() }
    }, this.opts.offlineCheckMs ?? 3000)
    timer.unref?.()
    const off = () => clearInterval(timer)
    return off
  }

  /** Over the cap (a machine offline for hours): drop the oldest stdin/ack frames first, then the oldest request (refused). kill/cancel stay. */
  private trim(machineId: string, q: Pending[]): void {
    const max = this.opts.maxQueue ?? MAX_QUEUE
    while (q.length > max) {
      let i = q.findIndex((p) => p.frame.type === 'spawn_ctl' && p.frame.op !== 'kill')
      if (i < 0) i = q.findIndex((p) => p.frame.type !== 'cancel' && !(p.frame.type === 'spawn_ctl'))
      if (i < 0) return
      const [p] = q.splice(i, 1)
      const rid = 'requestId' in p!.frame ? p!.frame.requestId : ''
      if (p!.frame.type !== 'spawn_ctl' && this.reqs.get(rid)?.frame === p!.frame) this.waiting.get(rid)?.({ type: 'refused', requestId: rid, reason: 'The queue for this computer is full' })
    }
  }
  private enqueue(machineId: string, frame: RequestFrame): void {
    const q = this.queues.get(machineId) ?? []
    q.push({ id: uid(), frame, enqueuedAtMs: Date.now(), bytes: 256 + ('contentBase64' in frame ? frame.contentBase64.length : 'data' in frame ? (frame.data?.length ?? 0) : 0) })
    this.queues.set(machineId, q)
    this.trim(machineId, q)
    const n = this.pending(machineId)
    for (const w of this.watchers.get(machineId) ?? []) w({ type: 'notify', pendingCount: n })
  }
}

const ADDR_AUDITS = 5
/** Routes under /uc, authenticated with the machine credential (not the owner token). */
export function bridgeRoutes(bridge: Bridge, audit?: (kind: string, data: Record<string, unknown>) => void): Hono<{ Variables: { machineId: string } }> {
  const app = new Hono<{ Variables: { machineId: string } }>()
  const lastAudit = new Map<string, number>() // a revoked computer retries forever: one auth_failure line per machine per minute
  const byAddr = new Map<string, number[]>() // the machine id is the caller's own word: a fresh id per request must not get a line each, so each address also gets at most ADDR_AUDITS a minute

  app.use('*', async (c, next) => {
    const machineId = c.req.header('x-machine-id')
    const cred = c.req.header('authorization')?.replace(/^Bearer /, '')
    if (!machineId || !cred || !bridge.verify(cred, machineId)) {
      const key = machineId?.slice(0, 200) ?? '', now = Date.now(), addr = clientKey(c)
      const recent = (byAddr.get(addr) ?? []).filter((t) => now - t < 60_000)
      if (byAddr.size > 1000) byAddr.clear()
      if (now - (lastAudit.get(key) ?? 0) > 60_000 && recent.length < ADDR_AUDITS) {
        if (lastAudit.size > 1000) lastAudit.clear()
        lastAudit.set(key, now)
        byAddr.set(addr, [...recent, now])
        audit?.('auth_failure', { scope: 'machine', machineId: machineId?.slice(0, 200), path: new URL(c.req.url).pathname }) // H6: never the credential
      }
      return c.json({ error: 'unauthorized' }, 401)
    }
    c.set('machineId', machineId)
    await next()
  })

  app.post('/hello', async (c) => { bridge.slideCredential(c.get('machineId')); return c.json(bridge.hello(c.get('machineId'), await c.req.json<UcHelloRequest>())) })

  app.get('/watch', (c) => {
    const machineId = c.get('machineId')
    const cred = c.req.header('authorization')!.replace(/^Bearer /, '') // the middleware already checked it
    return streamSSE(c, async (stream) => {
      stream.onAbort(bridge.onRevoke(machineId, () => stream.abort()))
      const send = (e: UcWatchEvent) => stream.writeSSE({ event: e.type, data: JSON.stringify(e) }).catch(() => {})
      const off = bridge.watch(machineId, (e) => void send(e))
      stream.onAbort(off)
      await send({ type: 'config', permission: bridge.askedLevel(machineId), ...(bridge.machines.get(machineId)?.label ? { name: bridge.machines.get(machineId)!.label } : {}) }) // before `connected`, which makes the daemon poll: no request is judged by a stale level
      await send({ type: 'connected', serverTime: Date.now() })
      if (bridge.pending(machineId) > 0) await send({ type: 'notify', pendingCount: bridge.pending(machineId) })
      while (!stream.aborted) {
        await stream.sleep(UC_HEARTBEAT_MS)
        if (!stream.aborted && !bridge.verify(cred, machineId)) break // revoked, re-minted or expired: backstop for onRevoke
        if (!stream.aborted) await send({ type: 'heartbeat', pendingCount: bridge.pending(machineId), permission: bridge.askedLevel(machineId) })
      }
    })
  })

  app.post('/poll', async (c) => {
    const body = await c.req.json<{ ackIds?: string[]; limit?: number; load?: unknown }>().catch(() => ({}) as { ackIds?: string[]; limit?: number; load?: unknown })
    bridge.slideCredential(c.get('machineId'))
    setMachineLoad(c.get('machineId'), body.load)
    return c.json({ requests: bridge.poll(c.get('machineId'), body.ackIds ?? [], body.limit ?? 10) })
  })

  app.post('/submit', async (c) => {
    const body = await c.req.json<Partial<UcSubmitRequest>>()
    const from = typeof body.stream === 'string' && Number.isSafeInteger(body.seq) ? { stream: body.stream, seq: body.seq! } : undefined
    bridge.submit(c.get('machineId'), body.frames ?? [], from)
    return c.json({ ok: true })
  })

  return app
}
