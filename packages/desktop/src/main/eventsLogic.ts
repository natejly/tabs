// Reconnect policy and gap handling for the main-process /events client. No electron imports: fetch, sleep and wake sources are injected so it can be tested.
import type { Entry, PendingApproval } from '@boathouse/protocol'
import { eventsBackoffMs } from './logic'

/** A rejected token will not fix itself in seconds: probe again only this often (plus jitter). */
export const UNAUTH_BACKOFF_MS = 5 * 60_000

/** +/-20% so every desktop does not reconnect to a restarting server in lockstep. */
export const jittered = (ms: number, rand: () => number = Math.random): number => Math.round(ms * (0.8 + 0.4 * rand()))

/** Delay before reconnect number `attempt`; a 401 waits the long backoff whatever the attempt. */
export const reconnectDelayMs = (attempt: number, unauthorized: boolean, rand: () => number = Math.random): number =>
  jittered(unauthorized ? UNAUTH_BACKOFF_MS : eventsBackoffMs(attempt), rand)

/** Pending approvals in a `GET /api/approvals` body; null when the shape is wrong. */
export function parsePendingApprovals(body: unknown): PendingApproval[] | null {
  return Array.isArray(body) ? body.filter((a): a is PendingApproval => typeof (a as PendingApproval)?.approvalId === 'string') : null
}

/** An Entry-shaped stand-in for a seeded approval, enough for notifyEntry (it reads body, agentId and sessionId). */
export const approvalAsEntry = (p: PendingApproval): Entry => ({
  seq: 0, updatedSeq: 0, entryId: `approval:${p.approvalId}`, agentId: p.agentId, sessionId: '', createdAt: p.createdAt,
  body: { kind: 'approval', status: 'pending', approvalId: p.approvalId, title: p.title, summary: p.summary, ...(p.intent && { intent: p.intent }) },
}) as unknown as Entry

/** Which approvals the owner has already been told about on this run: a replay or re-seed after a gap notifies only the new ones. */
export class ApprovalTracker {
  private known = new Set<string>()
  private seeded = false
  /** True the first time `id` is seen (then it should notify). */
  claim(id: string): boolean { if (this.known.has(id)) return false; this.known.add(id); return true }
  /** Registers the server's pending set; returns the ones not known before. The first seed of the run only records them (they were pending before the app opened). */
  seed(pending: PendingApproval[], quietBefore = Infinity): PendingApproval[] {
    const first = !this.seeded
    this.seeded = true
    if (first) { for (const p of pending) if (p.createdAt < quietBefore) this.claim(p.approvalId); return [] } // newer ones are still coming over the live stream: leave them unclaimed so it can notify
    return pending.filter((p) => this.claim(p.approvalId))
  }
}

/** Should this entry raise a notification? Live ones within 30 s always; after a resume, a pending approval created during the gap too. */
export function isFreshEntry(e: Entry, connectedAt: number, resumed: boolean): boolean {
  if (e.createdAt >= connectedAt - 30_000) return true
  return resumed && e.body.kind === 'approval' && e.body.status === 'pending'
}

/** Highest updatedSeq seen: the `since` for the next connection. */
export class SinceCursor {
  value = 0
  advance(e: { updatedSeq?: number }): void { if (typeof e.updatedSeq === 'number' && e.updatedSeq > this.value) this.value = e.updatedSeq }
  reset(): void { this.value = 0 }
}

/** Calls `onWake` on each false -> true edge of `getOnline` (polled), the closest thing the main process has to the browser's `online` event. Returns a stop function. */
export function watchOnline(getOnline: () => boolean, onWake: () => void, every = 5000, timers: { set: typeof setInterval; clear: typeof clearInterval } = { set: setInterval, clear: clearInterval }): () => void {
  let prev = getOnline()
  const t = timers.set(() => { const now = getOnline(); if (now && !prev) onWake(); prev = now }, every)
  ;(t as { unref?: () => void }).unref?.()
  return () => timers.clear(t)
}

/** The chunks of a stream, read as they come and kept until asked for. `ended` runs the moment it ends, also while the caller is still busy with something else. */
export function readAhead(body: NonNullable<Response['body']>, ended: () => void): AsyncIterable<Uint8Array> {
  const kept = new TransformStream<Uint8Array, Uint8Array>(undefined, undefined, { highWaterMark: Infinity })
  void body.pipeTo(kept.writable).then(ended, ended)
  return kept.readable as unknown as AsyncIterable<Uint8Array>
}

export interface StreamInfo { resumed: boolean; connectedAt: number; since: number; /** Call on every chunk: feeds the stall watchdog. */ touch(): void }
export interface LoopDeps {
  fetchFn?: typeof fetch
  url(): string
  token(): string | Promise<string>
  stallMs: number
  quitting(): boolean
  getSince(): number
  onUnauthorized(on: boolean): void
  /** Runs once the stream is open (HTTP 200): seed state, consume frames. Rejects when the stream ends abnormally. */
  onStream(res: Response, info: StreamInfo): Promise<void>
  onDown(): void
  onError?(e: unknown): void
  sleep?(ms: number): Promise<void>
  rand?(): number
}

/** Connect, consume, reconnect with `since`. `wake()` aborts whatever is in flight (even an "open" half-dead stream) and reconnects at once. 401 stops the fast retry loop. */
export function runEventsLoop(d: LoopDeps): { wake(): void; done: Promise<void> } {
  const fetchFn = d.fetchFn ?? fetch
  const sleep = d.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  let woken = false
  let current: AbortController | undefined
  let nudge: (() => void) | undefined
  const wake = () => { woken = true; current?.abort(); nudge?.() }
  const done = (async () => {
    for (let attempt = 0; !d.quitting(); ) {
      let unauthorized = false
      let dog: ReturnType<typeof setInterval> | undefined
      try {
        const connectedAt = Date.now()
        const ac = (current = new AbortController())
        let last = Date.now() // a dead stream (sleep, network change) never errors: abort it when pings stop
        const touch = () => { last = Date.now() }
        dog = setInterval(() => { if (Date.now() - last > d.stallMs) ac.abort() }, Math.min(5000, d.stallMs / 3))
        const since = d.getSince()
        const res = await fetchFn(`${d.url()}/events${since > 0 ? `?since=${since}` : ''}`, { headers: { authorization: `Bearer ${await d.token()}` }, signal: ac.signal })
        if (res.status === 401) { unauthorized = true; d.onUnauthorized(true); void res.body?.cancel().catch(() => {}) }
        else {
          if (!res.ok || !res.body) throw new Error(`events ${res.status}`)
          d.onUnauthorized(false)
          attempt = 0
          await d.onStream(res, { resumed: since > 0, connectedAt, since, touch })
        }
      } catch (e) {
        if (d.quitting()) return
        if (!woken) d.onError?.(e)
      } finally { clearInterval(dog); current = undefined; d.onDown() }
      if (woken) { woken = false; attempt = 0; continue }
      const wait = reconnectDelayMs(attempt++, unauthorized, d.rand)
      await Promise.race([sleep(wait), new Promise<void>((r) => { nudge = r })])
      nudge = undefined
      if (woken) { woken = false; attempt = 0 }
    }
  })()
  return { wake, done }
}
