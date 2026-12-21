/** Abort by `streamId`, and one provider call for identical in-flight requests. */

export const MAX_STREAMS = 64

const abortError = (): Error => Object.assign(new Error('aborted'), { name: 'AbortError' })
export const isAbort = (e: unknown): boolean => (e as { name?: string } | undefined)?.name === 'AbortError'

interface Shared<T> { ctl: AbortController; waiters: number; promise: Promise<T> }

export class Flights {
  private streams = new Map<string, AbortController>()
  private shared = new Map<string, Shared<unknown>>()

  get size(): number { return this.streams.size }
  get sharedSize(): number { return this.shared.size }

  /** A new request for `streamId` aborts the one before it. `parent` (the client's disconnect) aborts this one too. */
  begin(streamId: string, parent?: AbortSignal): { signal: AbortSignal; end(): void } {
    this.streams.get(streamId)?.abort()
    this.streams.delete(streamId) // re-insert so the oldest entry is the least recently started
    const ctl = new AbortController()
    this.streams.set(streamId, ctl)
    while (this.streams.size > MAX_STREAMS) {
      const [oldest, c] = this.streams.entries().next().value as [string, AbortController]
      c.abort()
      this.streams.delete(oldest)
    }
    const onParent = () => ctl.abort()
    if (parent?.aborted) ctl.abort()
    else parent?.addEventListener('abort', onParent, { once: true })
    return {
      signal: ctl.signal,
      end: () => {
        parent?.removeEventListener('abort', onParent)
        if (this.streams.get(streamId) === ctl) this.streams.delete(streamId)
      },
    }
  }

  /**
   * Runs `make` once per `key` while it is in flight; later callers await the same promise. Each caller leaves on its own `signal`;
   * the call itself is aborted only when every caller has left.
   */
  join<T>(key: string, signal: AbortSignal, make: (signal: AbortSignal) => Promise<T>): Promise<T> {
    let s = this.shared.get(key) as Shared<T> | undefined
    if (!s) {
      const ctl = new AbortController()
      const entry: Shared<T> = { ctl, waiters: 0, promise: undefined as unknown as Promise<T> }
      entry.promise = make(ctl.signal).finally(() => { if (this.shared.get(key) === entry) this.shared.delete(key) })
      entry.promise.catch(() => {}) // the waiters handle it; an abandoned call must not be an unhandled rejection
      this.shared.set(key, entry as Shared<unknown>)
      s = entry
    }
    const entry = s
    entry.waiters++
    return new Promise<T>((resolve, reject) => {
      let left = false
      const leave = (): boolean => {
        if (left) return false
        left = true
        signal.removeEventListener('abort', onAbort)
        if (--entry.waiters === 0) {
          if (this.shared.get(key) === entry) this.shared.delete(key)
          entry.ctl.abort()
        }
        return true
      }
      const onAbort = () => { if (leave()) reject(abortError()) }
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
      entry.promise.then((v) => { if (leave()) resolve(v) }, (e) => { if (leave()) reject(e) })
    })
  }
}
