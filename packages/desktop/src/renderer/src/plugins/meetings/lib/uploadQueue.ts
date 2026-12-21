// In-memory upload queue: FIFO, retry with backoff, capped; overflow drops the oldest and raises `lost`.
export const MAX_QUEUED = 20
export const MAX_ATTEMPTS = 8
/** A 4xx other than 408 and 429 (a 413, or a 404 after the meeting was deleted) never succeeds on a retry. */
export const retryableUpload = (err: unknown): boolean => {
  const s = (err as { status?: unknown } | null)?.status
  return !(typeof s === 'number' && s >= 400 && s < 500 && s !== 408 && s !== 429)
}
export const backoffMs = (attempt: number): number => Math.min(30_000, 1000 * 2 ** attempt)

export function createUploadQueue<T>(d: {
  send(item: T): Promise<unknown>
  /** Injected timer: resolves after ms. */
  wait(ms: number): Promise<void>
  /** False for an error that can never succeed on a retry (e.g. a 4xx): the chunk is dropped at once. Default: every error retries. */
  retryable?(err: unknown): boolean
  max?: number
  onChange?(): void
}) {
  const max = d.max ?? MAX_QUEUED
  const q: T[] = []
  let lost = false, running: Promise<void> | null = null

  async function drain() {
    while (q.length) {
      const item = q.shift()!
      for (let a = 0; ; a++) {
        try { await d.send(item); break } catch (e) {
          if (d.retryable && !d.retryable(e)) { lost = true; break }
          if (a + 1 >= MAX_ATTEMPTS) { lost = true; break }
          await d.wait(backoffMs(a))
        }
      }
      d.onChange?.()
    }
    running = null
  }
  return {
    push(item: T) {
      q.push(item)
      while (q.length > max) { q.shift(); lost = true }
      d.onChange?.()
      running ??= drain()
    },
    /** Resolves when everything queued so far was sent or given up on. */
    flush: async () => { await running },
    get pending() { return q.length },
    /** True once any chunk was dropped: show "Some audio could not be transcribed". */
    get lost() { return lost },
  }
}
