import { canSpeculate } from './endpoint'

/** Live STT finals differ from the delta text in case and punctuation only; those must not cost the head start. */
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim()

export interface EarlyResult { said: string; handoff: boolean; end?: boolean }
export interface EarlySpeak {
  /** Abort the committed turn (barge-in). A later `note` does not. */
  stop(): void
  speak(onDelta: (d: string) => void): Promise<EarlyResult>
}

/**
 * One model call started when a speculative transcript looks finished.
 * `stop` before `take` drops it. `take` of the same text speaks that call; anything else drops it.
 */
export function createEarlyTurn(run: (text: string, signal: AbortSignal, onDelta: (d: string) => void) => Promise<EarlyResult>) {
  let ac: AbortController | null = null
  let key = ''
  let buf = ''
  let live: ((d: string) => void) | null = null
  let pending: Promise<EarlyResult> | null = null

  const stop = () => {
    ac?.abort()
    ac = null
    pending = null
    key = ''
    buf = ''
    live = null
  }

  return {
    stop,
    note(text: string) {
      const t = text.trim()
      if (!canSpeculate(t)) { stop(); return }
      if (pending && norm(t) === norm(key)) return
      stop()
      key = t
      buf = ''
      ac = new AbortController()
      const signal = ac.signal
      pending = run(t, signal, (d) => {
        if (signal.aborted) return
        if (live) live(d)
        else buf += d
      }).catch((e: unknown) => {
        if (signal.aborted) return { said: '', handoff: false }
        throw e
      })
    },
    take(text: string): EarlySpeak | null {
      const t = text.trim()
      if (!pending || norm(t) !== norm(key)) { stop(); return null }
      const ctrl = ac
      const p = pending
      ac = null
      pending = null
      key = ''
      return {
        stop() { ctrl?.abort() },
        speak(onDelta) {
          const already = buf
          buf = ''
          live = onDelta
          if (already) onDelta(already)
          return p.finally(() => { if (live === onDelta) live = null })
        },
      }
    },
  }
}
