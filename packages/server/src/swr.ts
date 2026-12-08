/**
 * A generic stale-while-revalidate cache for one slow probe (a CLI status, a model list). Any plugin may use it.
 * - `get()` answers at once from the cache, even a stale or invalidated value, and refreshes in the background. Only the very first call (nothing cached) waits.
 * - Refreshes are single-flight: any number of callers share one run. An `invalidate()` during a run schedules exactly one more after it (the run may have read the old state).
 * - Every load is bounded by `timeoutMs`; a hung probe rejects, keeps the last good value, and is retried on the next ask after `retryMs`.
 */
export interface SwrOpts<T> {
  load(): Promise<T>
  /** How long a value counts as fresh; a function can shorten it for a degraded answer (a probe that timed out). */
  ttlMs: number | ((v: T) => number)
  timeoutMs: number
  /** After a failed load, wait this long before the next background attempt. Default 5 s. */
  retryMs?: number
  /** Test seam. */
  now?: () => number
}
export interface SwrValue<T> { value: T; /** When the value was loaded. */ at: number; /** Past its TTL or invalidated: a refresh is on its way. */ stale: boolean }
export interface Swr<T> {
  get(): Promise<SwrValue<T>>
  /** The cached value without any refresh, or undefined. */
  peek(): SwrValue<T> | undefined
  /** The value is no longer trusted: serve it as stale and refresh now in the background. */
  invalidate(): void
  /** Refresh if stale or empty (a timer's tick); resolves when the run ends. Never rejects. */
  warm(): Promise<void>
  /** Number of loads started (tests, diagnostics). */
  readonly loads: number
  /** Called after a refresh changed the value (compared as JSON). */
  onChange(f: (v: T) => void): () => void
}

export function swr<T>(o: SwrOpts<T>): Swr<T> {
  const now = o.now ?? Date.now
  let cur: { value: T; at: number; ttl: number; json: string } | undefined
  let dirty = false
  let again = false
  let flight: Promise<void> | undefined
  let failedAt = -Infinity
  let loads = 0
  const subs = new Set<(v: T) => void>()
  const run = (): Promise<void> => {
    if (flight) return flight
    loads++
    const p = (async () => {
      let timer: NodeJS.Timeout | undefined
      try {
        const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('probe timed out')), o.timeoutMs); timer.unref?.() })
        const value = await Promise.race([o.load(), late])
        const json = JSON.stringify(value)
        const changed = cur?.json !== json
        cur = { value, at: now(), ttl: typeof o.ttlMs === 'function' ? o.ttlMs(value) : o.ttlMs, json }
        failedAt = -Infinity
        if (!again) dirty = false // an invalidate that landed mid-run keeps the value stale until the rerun
        if (changed) for (const f of subs) { try { f(value) } catch { /* a listener must not break the refresh */ } }
      } catch (e) {
        failedAt = now()
        if (!cur) throw e // nothing to fall back to: the first caller sees the failure
      } finally { clearTimeout(timer) }
    })()
    flight = p.finally(() => {
      flight = undefined
      if (again) { again = false; void run().catch(() => {}) } // an invalidate landed mid-run
    })
    return flight
  }
  const isStale = (): boolean => !cur || dirty || now() - cur.at >= cur.ttl
  const kick = (): void => { if (flight || now() - failedAt < (o.retryMs ?? 5000)) return; void run().catch(() => {}) }
  const view = (): SwrValue<T> => ({ value: cur!.value, at: cur!.at, stale: isStale() })
  return {
    async get() {
      if (!cur) { await run(); return view() } // the first ask waits (bounded by timeoutMs); nothing else ever does
      if (isStale()) kick()
      return view()
    },
    peek: () => (cur ? view() : undefined),
    invalidate() {
      if (!cur && !flight) return // nothing cached and nothing running: the next get loads fresh anyway
      dirty = true
      if (flight) again = true
      else { failedAt = -Infinity; kick() }
    },
    async warm() { if (isStale()) { failedAt = -Infinity; await run().catch(() => {}) } },
    get loads() { return loads },
    onChange(f) { subs.add(f); return () => subs.delete(f) },
  }
}
