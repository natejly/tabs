import crypto from 'node:crypto'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { UC_HEARTBEAT_MS } from '@grokbot/protocol'
import type { Machine, RequestFrame, ResponseFrame, UcHelloRequest, UcWatchEvent } from '@grokbot/protocol'
import { Coll, type DB } from './db.js'
import type { Hub } from './events.js'
import { uid } from './util.js'

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const CONNECTED_WINDOW_MS = 45_000
const REDELIVER_MS = 30_000

interface Pending {
  id: string
  frame: RequestFrame
  enqueuedAtMs: number
  deliveredAt?: number
}
const isTerminal = (f: ResponseFrame) => f.type !== 'client' && !(f.type === 'control' && f.event === 'started')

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

  constructor(private db: DB, private hub: Hub) {
    this.machines = new Coll<Machine>(db, 'machines', 'machineId')
  }

  // ---- credentials ----
  mintCredential(machineId: string, label: string): string {
    const credential = crypto.randomBytes(32).toString('hex')
    this.db
      .prepare(
        `INSERT INTO credentials(machine_id,hash,label,created_at) VALUES(?,?,?,?)
         ON CONFLICT(machine_id) DO UPDATE SET hash=excluded.hash, label=excluded.label, created_at=excluded.created_at`,
      )
      .run(machineId, sha(credential), label, Date.now())
    return credential
  }
  verify(credential: string, machineId: string): boolean {
    const r = this.db.prepare('SELECT hash FROM credentials WHERE machine_id=?').get(machineId) as { hash: string } | undefined
    if (!r) return false
    const a = Buffer.from(r.hash), b = Buffer.from(sha(credential))
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  // ---- machines ----
  hello(machineId: string, h: UcHelloRequest): Machine {
    const label = h.label || (this.db.prepare('SELECT label FROM credentials WHERE machine_id=?').get(machineId) as { label: string } | undefined)?.label || machineId
    const m: Machine = {
      machineId, label, localRoot: h.localRoot, supervised: !!h.supervised,
      lastSeen: Date.now(), localToolPermission: h.localToolPermission,
    }
    this.machines.put(m)
    this.hub.publish('machine', m)
    return m
  }
  touch(machineId: string): void {
    const m = this.machines.get(machineId)
    if (m) this.machines.put({ ...m, lastSeen: Date.now() })
  }
  private isConnected(m: Machine): boolean {
    return (this.watchers.get(m.machineId)?.size ?? 0) > 0 || Date.now() - m.lastSeen < CONNECTED_WINDOW_MS
  }
  /** Most recently seen machine that is currently connected. */
  connectedMachine(): Machine | undefined {
    return this.machines.list().filter((m) => this.isConnected(m)).sort((a, b) => b.lastSeen - a.lastSeen)[0]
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
    o: { onFrame?: (f: ResponseFrame) => void; signal?: AbortSignal; timeoutMs: number },
  ): Promise<ResponseFrame> {
    const machine = this.connectedMachine()
    if (!machine) return Promise.reject(new Error('No computer is connected. Open the desktop app.'))
    const rid = 'requestId' in frame ? frame.requestId : uid()
    return new Promise((resolve, reject) => {
      const done = (fn: () => void) => {
        clearTimeout(timer)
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
        done(() => reject(new Error(`Timed out waiting for the computer after ${Math.round(o.timeoutMs / 1000)}s`)))
      }, o.timeoutMs)
      this.waiting.set(rid, (f) => {
        o.onFrame?.(f)
        if (isTerminal(f)) done(() => resolve(f))
      })
      if (o.signal?.aborted) return onAbort()
      o.signal?.addEventListener('abort', onAbort, { once: true })
      this.enqueue(machine.machineId, frame)
    })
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
export function bridgeRoutes(bridge: Bridge): Hono<{ Variables: { machineId: string } }> {
  const app = new Hono<{ Variables: { machineId: string } }>()

  app.use('*', async (c, next) => {
    const machineId = c.req.header('x-machine-id')
    const cred = c.req.header('authorization')?.replace(/^Bearer /, '')
    if (!machineId || !cred || !bridge.verify(cred, machineId)) return c.json({ error: 'unauthorized' }, 401)
    c.set('machineId', machineId)
    await next()
  })

  app.post('/hello', async (c) => c.json(bridge.hello(c.get('machineId'), await c.req.json<UcHelloRequest>())))

  app.get('/watch', (c) => {
    const machineId = c.get('machineId')
    return streamSSE(c, async (stream) => {
      const send = (e: UcWatchEvent) => stream.writeSSE({ event: e.type, data: JSON.stringify(e) }).catch(() => {})
      const off = bridge.watch(machineId, (e) => void send(e))
      stream.onAbort(off)
      await send({ type: 'connected', serverTime: Date.now() })
      if (bridge.pending(machineId) > 0) await send({ type: 'notify', pendingCount: bridge.pending(machineId) })
      while (!stream.aborted) {
        await stream.sleep(UC_HEARTBEAT_MS)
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
