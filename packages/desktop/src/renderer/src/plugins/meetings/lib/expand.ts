// When to re-expand the live notes (pure).
export const EXPAND_EVERY_MS = 45_000

/** Only when something changed since the last expansion, none is running, and 45 s have passed. */
export function shouldExpand(o: { lastNotes: string; notes: string; lastCount: number; count: number; inFlight: boolean; lastAt: number; now: number }): boolean {
  if (o.inFlight || o.now - o.lastAt < EXPAND_EVERY_MS) return false
  return o.notes !== o.lastNotes || o.count !== o.lastCount
}
