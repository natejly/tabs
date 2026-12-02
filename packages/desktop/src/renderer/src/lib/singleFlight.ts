/** Wraps an async send so a second call while the first is still running is dropped (Enter then click, a double Enter, a suggestion tapped twice). */
export function singleFlight<A extends unknown[]>(fn: (...a: A) => Promise<void>): (...a: A) => Promise<void> {
  let busy = false
  return async (...a) => { if (busy) return; busy = true; try { await fn(...a) } finally { busy = false } }
}
