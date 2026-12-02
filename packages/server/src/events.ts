import type { SseChannel, SseChannelMap } from '@boathouse/protocol'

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

type Sender = ((event: string, data: unknown) => void) & { after(job: () => Promise<unknown>): Promise<void>; readonly closed: boolean; readonly pendingBytes: number; readonly pendingFrames: number }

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
  type Item = { run: () => Promise<unknown>; bytes: number; done: () => void }
  let queue: Item[] = []
  let bytes = 0
  let frames = 0
  let closed = false
  let pumping = false
  const close = (why: 'overflow' | 'stalled') => {
    if (closed) return
    closed = true
    const rest = queue
    queue = []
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
    if (frames + 1 > maxFrames || bytes + size > maxBytes) { close('overflow'); return Promise.resolve() }
    return new Promise<void>((done) => { queue.push({ run, bytes: size, done }); bytes += size; frames++; void pump() })
  }
  const send = ((event: string, data: unknown) => {
    let body: string
    try { body = JSON.stringify(data) } catch { return }
    void enqueue(() => write(event, body), body.length + event.length)
  }) as Sender
  send.after = (job) => enqueue(job, 0)
  Object.defineProperties(send, { closed: { get: () => closed }, pendingBytes: { get: () => bytes }, pendingFrames: { get: () => frames } })
  return send
}
