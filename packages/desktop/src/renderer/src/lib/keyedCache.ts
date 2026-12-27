/**
 * A small bounded cache for stale-while-revalidate reads: a view that mounts again paints the last value at once, then refreshes it in the background.
 * Least recently used goes first past `max`; a value older than `ttlMs` is not served (it would read as live when it is not), so a tab left for hours shows its skeleton, not hours-old state.
 */
export interface KeyedCache<T> {
  /** The value for `key` (and mark it recently used), or undefined when absent or past its ttl. */
  get(key: string): T | undefined
  set(key: string, v: T): void
  delete(key: string): void
  /** Drop every key for which `pred` is true (a session or Bot went away). */
  deleteWhere(pred: (key: string) => boolean): void
  clear(): void
  readonly size: number
}

export function keyedCache<T>(o: { max: number; ttlMs?: number; now?: () => number }): KeyedCache<T> {
  const now = o.now ?? Date.now
  const m = new Map<string, { v: T; at: number }>() // Map order is recency: oldest first
  return {
    get(key) {
      const e = m.get(key)
      if (!e) return undefined
      if (o.ttlMs !== undefined && now() - e.at > o.ttlMs) { m.delete(key); return undefined }
      m.delete(key); m.set(key, e)
      return e.v
    },
    set(key, v) {
      m.delete(key); m.set(key, { v, at: now() })
      while (m.size > o.max) m.delete(m.keys().next().value!)
    },
    delete: (key) => void m.delete(key),
    deleteWhere(pred) { for (const k of [...m.keys()]) if (pred(k)) m.delete(k) },
    clear: () => m.clear(),
    get size() { return m.size },
  }
}
