/** One animation frame of terminal output. An oversized queue keeps the tail and asks for a reset. */
export const TERM_CHUNK = 16_384
export const TERM_QUEUE = 256 * 1024
/** Matches the server page size. A full page means more is waiting. */
export const TERM_PAGE = 32 * 1024

export function takeChunk(queue: string, reset: boolean): { chunk: string; rest: string; reset: boolean } {
  let q = queue
  let r = reset
  if (q.length > TERM_QUEUE) { q = q.slice(-TERM_QUEUE); r = true }
  return { chunk: q.slice(0, TERM_CHUNK), rest: q.slice(Math.min(TERM_CHUNK, q.length)), reset: r }
}

/** Runs `fn` unless the last call is still in flight: an overlapping poll would read the same offset twice and write the same output twice. */
export function singleFlight(fn: () => Promise<void>): () => Promise<void> {
  let busy = false
  return async () => { if (busy) return; busy = true; try { await fn() } finally { busy = false } }
}
