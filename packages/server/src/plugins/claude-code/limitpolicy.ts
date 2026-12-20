// Usage-limit policy for coding sessions (P23): what to do at a limit, the retry delays when a resumed turn is refused again, and the fallback model for a new session while a plan is out of usage. Pure; the runner owns the timers.

/** A resumed turn the provider refuses again is tried after 2, 5, then 15 minutes, then left for the owner. */
const REFUSED_MS = [2, 5, 15].map((m) => m * 60_000)
export const refusedDelay = (tries: number): number | undefined => REFUSED_MS[tries]

/** Engine -> when its limit lifts. Only the runner writes it; a new session reads it to pick the fallback model. */
const limited = new Map<string, number>()
export const markLimited = (engine: string, until: number): void => { limited.set(engine, until) }
export const clearLimited = (engine: string): void => { limited.delete(engine) }
export const limitedUntil = (engine: string, now: number): number | undefined => { const t = limited.get(engine); if (t !== undefined && t <= now) { limited.delete(engine); return undefined } return t }

/** The model a new session starts on: the fallback when the engine is out of usage and the owner named one and asked for no model of their own (or the Default). */
export function startModel(o: { model?: string; engine: string; fallback: string; now: number }): { model?: string; usingFallback?: { from: string; until?: number } } {
  const until = limitedUntil(o.engine, o.now)
  if (until === undefined || !o.fallback || (o.model && o.model !== 'default') || o.model === o.fallback) return o.model ? { model: o.model } : {}
  return { model: o.fallback, usingFallback: { from: o.model || 'default', until } }
}
