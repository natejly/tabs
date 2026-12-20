import { diffEntry, SSE_ENTRY_DELTA, type Entry, type SseChannel, type SseChannelMap } from '@boathouse/protocol'

export type Subscriber = (channel: SseChannel, payload: SseChannelMap[SseChannel]) => void

/** In-process fan-out for the /events SSE stream. */
export class Hub {
  private subs = new Set<Subscriber>()
  /** Open /events streams that asked for the `activity` line (simple chat). Zero = nobody sees it, so no summary calls. */
  activityViewers = 0
  publish<C extends SseChannel>(channel: C, payload: SseChannelMap[C]): void {
    for (const s of this.subs) {
      try {
        s(channel, payload)
      } catch {
        /* a dead subscriber must not break the publisher */
      }
    }
  }
  subscribe(s: Subscriber): () => void {
    this.subs.add(s)
    return () => this.subs.delete(s)
  }
}

/** Keep proxies from buffering or transforming the stream. */
export const SSE_HEADERS = { 'X-Accel-Buffering': 'no', 'Cache-Control': 'no-cache, no-transform' } as const

type Sender = ((event: string, data: unknown) => void) & { latest<T>(key: string, payload: T, size: number, encode: (latest: T) => [event: string, body: unknown] | null): void; after(job: () => Promise<unknown>): Promise<void>; readonly closed: boolean; readonly pendingBytes: number; readonly pendingFrames: number }

export type SSEQueueOpts = {
  maxBytes?: number
  maxFrames?: number
  /** A write that has not settled in this long means the peer stopped reading. */
  writeTimeoutMs?: number
  /** Called once when the queue gives up (over limit or a stalled write); the caller ends the stream and the client reconnects with ?since=. */
  onClose?: (why: 'overflow' | 'stalled') => void
}
export const SSE_QUEUE_MAX_BYTES = 4 * 1024 * 1024
export const SSE_QUEUE_MAX_FRAMES = 2000
export const SSE_WRITE_TIMEOUT_MS = 15_000

/** One SSE write at a time, in a bounded queue. Idle and the activity clear are published back to back; overlapping writes can drop a frame.
 *  A subscriber that stops reading is closed (over the byte/frame limit, or a write stuck past the timeout) instead of buffering forever; nothing is lost because the client resumes with ?since=. */
export function enqueueSSE(write: (event: string, data: string) => Promise<unknown>, opts: SSEQueueOpts = {}): Sender {
  const maxBytes = opts.maxBytes ?? SSE_QUEUE_MAX_BYTES
  const maxFrames = opts.maxFrames ?? SSE_QUEUE_MAX_FRAMES
  const timeoutMs = opts.writeTimeoutMs ?? SSE_WRITE_TIMEOUT_MS
  type Item = { run: () => Promise<unknown>; bytes: number; done: () => void; key?: string }
  let queue: Item[] = []
  const keyed = new Map<string, Item>() // queued, not yet started: still replaceable
  let bytes = 0
  let frames = 0
  let closed = false
  let pumping = false
  const close = (why: 'overflow' | 'stalled') => {
    if (closed) return
    closed = true
    const rest = queue
    queue = []
    keyed.clear()
    bytes = 0
    frames = 0
    for (const it of rest) it.done()
    try { opts.onClose?.(why) } catch { /* the stream is already going away */ }
  }
  const pump = async () => {
    if (pumping) return
    pumping = true
    while (queue.length && !closed) {
      const it = queue.shift()!
      if (it.key !== undefined) keyed.delete(it.key)
      let timer: NodeJS.Timeout | undefined
      const stalled = new Promise<'stalled'>((r) => { timer = setTimeout(() => r('stalled'), timeoutMs); timer.unref?.() })
      let res: unknown
      try { res = await Promise.race([it.run().then(() => 'ok', () => 'ok'), stalled]) } finally { clearTimeout(timer) }
      bytes -= it.bytes
      frames--
      it.done()
      if (res === 'stalled') close('stalled')
    }
    pumping = false
  }
  const enqueue = (run: () => Promise<unknown>, size: number): Promise<void> => {
    if (closed) return Promise.resolve()
    if (frames + 1 > maxFrames || (frames > 0 && bytes + size > maxBytes)) { close('overflow'); return Promise.resolve() } // an empty queue always takes one frame, however big: closing would only make the client re-ask for the same thing
    return new Promise<void>((done) => { queue.push({ run, bytes: size, done }); bytes += size; frames++; void pump() })
  }
  const send = ((event: string, data: unknown) => {
    let body: string
    try { body = JSON.stringify(data) } catch { return }
    void enqueue(() => write(event, body), body.length + event.length)
  }) as Sender
  send.after = (job) => enqueue(job, 0)
  /** Coalescing send: if a frame for `key` is still queued (not yet being written), replace its payload with this newer one instead of queueing history. A slow link then drains latest state, not every intermediate version. `encode` runs at write time so a delta is computed against what was actually sent. */
  send.latest = <T,>(key: string, payload: T, size: number, encode: (latest: T) => [string, unknown] | null) => {
    // A newer state goes to the TAIL, never into the old slot: the client resumes from the highest updatedSeq it saw, so frames must stay in nondecreasing order or a drop would skip the ones it jumped over.
    const q = keyed.get(key)
    if (q) { const i = queue.indexOf(q); if (i >= 0) { queue.splice(i, 1); bytes -= q.bytes; frames-- } keyed.delete(key) }
    if (closed) return
    const cur = payload
    const it: Item = { run: () => { const f = encode(cur); if (!f) return Promise.resolve(); let body: string; try { body = JSON.stringify(f[1]) } catch { return Promise.resolve() } return write(f[0], body) }, bytes: size, done: () => {}, key }
    if (frames + 1 > maxFrames || (frames > 0 && bytes + size > maxBytes)) { close('overflow'); return }
    keyed.set(key, it)
    queue.push(it); bytes += size; frames++; void pump()
  }
  Object.defineProperties(send, { closed: { get: () => closed }, pendingBytes: { get: () => bytes }, pendingFrames: { get: () => frames } })
  return send
}

/** Cap on entries remembered per connection for delta encoding; only live (streaming) entries are ever diffed, so recency is enough. */
const DELTA_MEMORY = 64

/**
 * The /events sender for `entry` frames: always coalesces queued frames per entry id and, when the client opted in (`delta`), sends a small
 * delta for an entry whose only change is an appended string field, relative to the last full state THIS connection wrote.
 * A first sight, replay, or any other change goes out as the ordinary full frame, so non-opted clients see exactly the old frames.
 */
export function entrySender(send: Sender, delta: boolean): (e: Entry, replay?: boolean) => void {
  const held = new Map<string, Entry>() // what the client has after everything written so far
  const remember = (e: Entry) => { held.delete(e.entryId); held.set(e.entryId, e); if (held.size > DELTA_MEMORY) held.delete(held.keys().next().value!) }
  return (e, replay) => {
    let size = 256
    for (const v of Object.values(e.body as unknown as Record<string, unknown>)) if (typeof v === 'string') size += v.length
    if (replay) size = 0 // replay is a bounded burst of rows already in memory, written before anything can drain: counting it against the byte budget closed the stream before one frame went out, forever
    send.latest(`entry:${e.entryId}`, e, size, (latest) => {
      const prev = delta ? held.get(latest.entryId) : undefined
      const d = prev && diffEntry(prev, latest)
      if (delta) remember(latest)
      return d ? [SSE_ENTRY_DELTA, d] : ['entry', latest]
    })
  }
}
