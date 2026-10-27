/** Cloud read-aloud with a local stand-in: when the cloud voice fails (provider error, rate limit, offline), this utterance and the rest of the call speak locally. */
export function cloudWithLocalFallback<A extends unknown[]>(cloud: (text: string, signal: AbortSignal, ...a: A) => Promise<void>, local: (text: string, signal: AbortSignal) => Promise<void>): (text: string, signal: AbortSignal, ...a: A) => Promise<void> {
  let down = false
  return async (text, signal, ...a) => {
    if (!down) {
      try { return await cloud(text, signal, ...a) } catch (e) {
        if (signal.aborted) throw e
        down = true
      }
    }
    await local(text, signal)
  }
}
