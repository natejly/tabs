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

/** One SSE write at a time. Idle and the activity clear are published back to back; overlapping writes can drop a frame. */
export function enqueueSSE(write: (event: string, data: string) => Promise<unknown>): (event: string, data: unknown) => void {
  let chain: Promise<unknown> = Promise.resolve()
  return (event, data) => {
    let body: string
    try { body = JSON.stringify(data) } catch { return }
    chain = chain.then(() => write(event, body)).catch(() => {})
  }
}
