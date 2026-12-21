/** Sliding-window limiter: at most `max` hits per `windowMs`. Clock injectable for tests. */
export function slidingLimiter(max: number, windowMs: number, now: () => number = Date.now): () => boolean {
  let hits: number[] = []
  return () => {
    const t = now()
    hits = hits.filter((h) => t - h < windowMs)
    if (hits.length >= max) return false
    hits.push(t)
    return true
  }
}
