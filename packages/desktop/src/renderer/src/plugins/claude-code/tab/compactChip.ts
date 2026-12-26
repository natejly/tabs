/** A Claude prompt cache lasts five minutes on an API key, an hour on a subscription (the session says which): a long conversation sent after that re-reads all of it at full price. */
export const CACHE_IDLE_MS = 5 * 60_000
/** Below this the conversation is short enough that compacting first is not worth a turn. */
export const COMPACT_MIN_TOKENS = 20_000

/** Whether the "Compact" chip shows next to Send: an idle Claude session whose cache has lapsed (or that was put to sleep) and whose context is long. */
export function compactChipShows(p: { claude: boolean; running: boolean; tokens: number; idleMs: number; sleeping: boolean; ttlMs?: number }): boolean {
  return p.claude && !p.running && p.tokens >= COMPACT_MIN_TOKENS && (p.sleeping || p.idleMs >= (p.ttlMs ?? CACHE_IDLE_MS))
}

export const compactLabel = (tokens: number): string => `Compact · ${tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : tokens}`
