import crypto from 'node:crypto'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { UC_HEARTBEAT_MS } from '@boathouse/protocol'
import type { Agent, Machine, Platform, RequestFrame, ResponseFrame, UcHelloRequest, UcWatchEvent } from '@boathouse/protocol'
import { Coll, kvGet, kvSet, type DB } from './db.js'
import type { Hub } from './events.js'
import { uid } from './util.js'

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const ONLINE_WINDOW_MS = 30_000 // H8: online = watch stream open or polled within this window
const PICKUP_MS = 30_000 // H8: a request the daemon has not picked up by then fails
const CRED_TTL_MS = 12 * 3600_000 // H11
const REDELIVER_MS = 30_000
export const OFFLINE_MESSAGE = 'Your computer is offline or not responding'
/** The daemon took the request but did not answer in time (same message as offline, so callers that show it are unchanged). */
export class BridgeTimeoutError extends Error {
  constructor() { super(OFFLINE_MESSAGE) }
}

export interface BridgeOpts {
  /** H7: refuse requests while the kill switch is on. */
  halted?: () => boolean
  audit?: (kind: string, agentId: string | undefined, data: Record<string, unknown>) => void
  /** Overridable for tests. */
  pickupMs?: number
  onlineMs?: number
  /** How often watchOffline re-checks a machine (ms). */
  offlineCheckMs?: number
}

/** A daemon that did not advertise `spawn` (an old one) cannot run a coding session. */
export const SPAWN_UNSUPPORTED = "This computer's Tabs helper is too old to run coding sessions. Update it."
export const machineCanSpawn = (m: Pick<Machine, 'capabilities'>): boolean => m.capabilities?.spawn === true

interface Pending {
  id: string
  frame: RequestFrame
  enqueuedAtMs: number
  deliveredAt?: number
}
const isTerminal = (f: ResponseFrame) => f.type !== 'client' && !(f.type === 'control' && (f.event === 'started' || f.event === 'drain'))

/**
 * Server side of the user-computer bridge. The daemon only dials out: it holds a watch SSE, polls for
 * request frames and submits response frames. Queues are in memory (a restart drops in-flight host calls,
 * whose tool calls die with the process anyway). ponytail: one queue per machine, no persistence.
 */
export class Bridge {
  readonly machines: Coll<Machine>
  private queues = new Map<string, Pending[]>()
  private waiting = new Map<string, (f: ResponseFrame) => void>() // requestId -> handler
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
      .run(machineId, sha(credential), label, Date.now())
    if (home) kvSet(this.db, `bridge_home:${machineId}`, '1')
    else {
      this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_home:${machineId}`)
      const m = this.machines.get(machineId) // the row keeps `home` until the next hello otherwise
      if (m?.home) this.machines.put({ ...m, home: undefined })
    }
    this.opts.audit?.('credential_mint', undefined, { machineId, label }) // never the credential itself
    return credential
  }
  verify(credential: string, machineId: string): boolean {
    const r = this.db.prepare('SELECT hash, created_at FROM credentials WHERE machine_id=?').get(machineId) as { hash: string; created_at: number } | undefined
    if (!r || Date.now() - r.created_at > CRED_TTL_MS) return false
    const a = Buffer.from(r.hash), b = Buffer.from(sha(credential))
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  /** A machine this server already knows by id: it said hello or holds a credential. */
  known(machineId: string): boolean {
    return !!this.machines.get(machineId) || !!this.db.prepare('SELECT 1 FROM credentials WHERE machine_id=?').get(machineId)
  }

  /** The home computer: its machine row says so, or its credential was minted as home (the row may not exist yet). */
  isHome(machineId: string): boolean {
    return this.machines.get(machineId)?.home === true || kvGet(this.db, `bridge_home:${machineId}`) === '1'
  }

  revokeCredential(machineId: string): void {
    this.db.prepare('DELETE FROM credentials WHERE machine_id=?').run(machineId)
    this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_home:${machineId}`)
    this.db.prepare('DELETE FROM settings WHERE key=?').run(`bridge_secrets:${machineId}`) // a re-paired machine starts untrusted
    const m = this.machines.get(machineId)
    if (m?.secrets) this.machines.put({ ...m, secrets: undefined })
    for (const close of [...(this.streams.get(machineId) ?? [])]) close()
  }
  /** Run `close` when this machine's credential is revoked; returns the unregister fn. */
  onRevoke(machineId: string, close: () => void): () => void {
    const set = this.streams.get(machineId) ?? this.streams.set(machineId, new Set()).get(machineId)!
    set.add(close)
    return () => void set.delete(close)
  }

  // ---- machines ----
  hello(machineId: string, h: UcHelloRequest, home = kvGet(this.db, `bridge_home:${machineId}`) === '1'): Machine {
    const label = h.label || (this.db.prepare('SELECT label FROM credentials WHERE machine_id=?').get(machineId) as { label: string } | undefined)?.label || machineId
    const m: Machine = {
      machineId, label, localRoot: h.localRoot, supervised: !!h.supervised,
      lastSeen: Date.now(), localToolPermission: h.localToolPermission, platform: h.platform ?? 'darwin', // an old daemon without it is a Mac
      ...(home ? { home: true } : {}),
      ...(h.capabilities ? { capabilities: { ...h.capabilities } } : {}),
      ...(kvGet(this.db, `bridge_secrets:${machineId}`) === '1' ? { secrets: true } : {}),
    }
    this.machines.put(m)
    const out = { ...m, online: true }
    this.hub.publish('machine', out)
    return out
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
    return (this.watchers.get(m.machineId)?.size ?? 0) > 0 || Date.now() - m.lastSeen < (this.opts.onlineMs ?? ONLINE_WINDOW_MS)
  }
  /** Machines with `online` computed (H8). */
  listMachines(): Machine[] {
    return this.machines.list().map((m) => ({ ...m, platform: m.platform ?? 'darwin', online: this.isConnected(m) }))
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
  /** Where an agent's host tools run: its box (else the global one, else home). An offline box falls back to home/most recent and says which one it skipped. */
  resolveBox(agent: Agent, settings: { agentBox: string | null }): { machine: Machine; fallbackFrom?: Machine } | undefined {
    const wanted = agent.agentBox ?? settings.agentBox
    const machine = this.connectedMachine(wanted ?? undefined)
    if (!machine) return undefined
    if (!wanted || machine.machineId === wanted) return { machine }
    return { machine, fallbackFrom: this.machines.get(wanted) ?? ({ machineId: wanted, label: 'an unpaired computer' } as Machine) } // a forgotten box is still announced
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
    const q = (this.queues.get(machineId) ?? []).filter((p) => !ackIds.includes(p.id))
    this.queues.set(machineId, q)
    const out = q.filter((p) => !p.deliveredAt || now - p.deliveredAt > REDELIVER_MS).slice(0, Math.max(1, limit))
    for (const p of out) p.deliveredAt = now
    return out.map(({ id, frame, enqueuedAtMs }) => ({ id, frame, enqueuedAtMs }))
  }
  submit(machineId: string, frames: ResponseFrame[]): void {
    this.touch(machineId)
    for (const f of frames) this.waiting.get(f.requestId)?.(f)
  }

  // ---- tool-facing ----
  /**
   * Queue `frame` for the connected machine and resolve with its terminal response frame
   * (control exit, file, file_error or refused). Every frame, including streamed output, goes to `onFrame`.
   */
  request(
    frame: RequestFrame,
    o: { onFrame?: (f: ResponseFrame) => void; signal?: AbortSignal; timeoutMs: number; /** Run on this machine; offline = reject (the caller decides on a fallback). */ machineId?: string },
  ): Promise<ResponseFrame> {
    if (this.opts.halted?.()) return Promise.reject(new Error('Tabs is stopped. Resume in Settings.'))
    const machine = this.connectedMachine(o.machineId)
    if (o.machineId && machine?.machineId !== o.machineId) return Promise.reject(new Error(OFFLINE_MESSAGE))
    if (!machine)
      return Promise.reject(new Error(this.machines.list().length ? OFFLINE_MESSAGE : 'No computer is connected. Open the desktop app.'))
    const rid = 'requestId' in frame ? frame.requestId : uid()
    const audit = (kind: string, extra: Record<string, unknown> = {}) =>
      this.opts.audit?.(kind, undefined, { machineId: machine.machineId, requestId: rid, type: frame.type, ...extra })
    audit('bridge_request', frame.type === 'spawn' ? { command: frame.command.split('/').pop(), cwd: frame.cwd } : frame.type === 'spawn_ctl' ? { op: frame.op, spawnId: frame.spawnId } : frame.type === 'upload' ? { path: frame.path } : frame.type === 'imsg' || frame.type === 'desktop' ? { op: frame.op } : { ...frame, contentBase64: undefined }) // imsg args hold message text and handles: never logged
    return new Promise((resolve, reject) => {
      const done = (fn: () => void) => {
        clearTimeout(timer)
        clearTimeout(pickupTimer)
        this.waiting.delete(rid)
        o.signal?.removeEventListener('abort', onAbort)
        fn()
      }
      const cancel = () => this.enqueue(machine.machineId, { type: 'cancel', requestId: rid })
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
      this.waiting.set(rid, (f) => {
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

  private enqueue(machineId: string, frame: RequestFrame): void {
    const q = this.queues.get(machineId) ?? []
    q.push({ id: uid(), frame, enqueuedAtMs: Date.now() })
    this.queues.set(machineId, q)
    const n = this.pending(machineId)
    for (const w of this.watchers.get(machineId) ?? []) w({ type: 'notify', pendingCount: n })
  }
}

/** Routes under /uc, authenticated with the machine credential (not the owner token). */
export function bridgeRoutes(bridge: Bridge, audit?: (kind: string, data: Record<string, unknown>) => void): Hono<{ Variables: { machineId: string } }> {
  const app = new Hono<{ Variables: { machineId: string } }>()

  app.use('*', async (c, next) => {
    const machineId = c.req.header('x-machine-id')
    const cred = c.req.header('authorization')?.replace(/^Bearer /, '')
    if (!machineId || !cred || !bridge.verify(cred, machineId)) {
      audit?.('auth_failure', { scope: 'machine', machineId: machineId?.slice(0, 200), path: new URL(c.req.url).pathname }) // H6: never the credential
      return c.json({ error: 'unauthorized' }, 401)
    }
    c.set('machineId', machineId)
    await next()
  })

  app.post('/hello', async (c) => c.json(bridge.hello(c.get('machineId'), await c.req.json<UcHelloRequest>())))

  app.get('/watch', (c) => {
    const machineId = c.get('machineId')
    const cred = c.req.header('authorization')!.replace(/^Bearer /, '') // the middleware already checked it
    return streamSSE(c, async (stream) => {
      stream.onAbort(bridge.onRevoke(machineId, () => stream.abort()))
      const send = (e: UcWatchEvent) => stream.writeSSE({ event: e.type, data: JSON.stringify(e) }).catch(() => {})
      const off = bridge.watch(machineId, (e) => void send(e))
      stream.onAbort(off)
      await send({ type: 'connected', serverTime: Date.now() })
      if (bridge.pending(machineId) > 0) await send({ type: 'notify', pendingCount: bridge.pending(machineId) })
      while (!stream.aborted) {
        await stream.sleep(UC_HEARTBEAT_MS)
        if (!stream.aborted && !bridge.verify(cred, machineId)) break // revoked, re-minted or expired: backstop for onRevoke
        if (!stream.aborted) await send({ type: 'heartbeat', pendingCount: bridge.pending(machineId) })
      }
    })
  })

  app.post('/poll', async (c) => {
    const body = await c.req.json<{ ackIds?: string[]; limit?: number }>().catch(() => ({}) as { ackIds?: string[]; limit?: number })
    return c.json({ requests: bridge.poll(c.get('machineId'), body.ackIds ?? [], body.limit ?? 10) })
  })

  app.post('/submit', async (c) => {
    const body = await c.req.json<{ frames?: ResponseFrame[] }>()
    bridge.submit(c.get('machineId'), body.frames ?? [])
    return c.json({ ok: true })
  })

  return app
}
