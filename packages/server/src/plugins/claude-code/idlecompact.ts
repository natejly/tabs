// Compacting a long idle session (P23, T3's idle compaction): a Claude Code session over 200k tokens that sits idle loses its prompt cache after its lifetime (cachettl.ts), so the next message pays for the whole context again.

export const IDLE_OVER = 200_000
export const CACHE_MS = 5 * 60_000
/** "Before the cache expires": a minute before a short cache lapses, two before an hour-long one (T3). */
export const beforeExpiryMs = (ttl = CACHE_MS): number => ttl - (ttl > CACHE_MS ? 2 : 1) * 60_000

type Mode = 'never' | 'on-return' | 'before-expiry'

/** Whether the owner's next message should be preceded by a compaction: the setting says so, the context is long and the session has sat idle past the cache. */
export function compactOnReturn(o: { mode: Mode; engine: string | undefined; tokens: number | undefined; idleSince: number | undefined; now: number; ttl?: number }): boolean {
  return o.mode === 'on-return' && (o.engine ?? 'claude-code') === 'claude-code' && (o.tokens ?? 0) > IDLE_OVER && o.idleSince !== undefined && o.now - o.idleSince >= (o.ttl ?? CACHE_MS)
}
/** Whether to compact when the pre-expiry timer fires (the session is still idle and still long). */
export function compactBeforeExpiry(o: { mode: Mode; engine: string | undefined; tokens: number | undefined; idle: boolean }): boolean {
  return o.mode === 'before-expiry' && o.idle && (o.engine ?? 'claude-code') === 'claude-code' && (o.tokens ?? 0) > IDLE_OVER
}
