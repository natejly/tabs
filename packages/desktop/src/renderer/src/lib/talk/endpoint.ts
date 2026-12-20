/**
 * Adaptive end-of-turn: how long to wait in silence before the turn is over.
 * A short quiet threshold fires first (the caller starts transcribing then); the hold below decides when the turn is really done.
 * Heuristic, not a model: punctuation of the latest partial transcript, a falling tail, then clamp to [minMs, maxMs].
 * ponytail: Pipecat's Smart Turn (ONNX) needs onnxruntime-web wasm under the renderer CSP; swap it in here when that is worth it.
 */
export interface HoldInput {
  /** Latest (partial or speculative) transcript of this turn; undefined while none has come back. */
  text?: string
  /** The owner's "longest pause" setting: the ceiling. */
  maxMs: number
  minMs?: number
  /** Energy fell away at the end (the voice trailed off like a finished sentence). */
  tailDrop?: boolean
}

/**
 * Floor for the end-of-turn silence after a finished phrase. Baseline measured 1200 ms here, which was the biggest single stage
 * (hold + STT + model + TTS = about 4.5 s). 600 ms is enough when the text reads complete (terminal punctuation).
 * Natural mid-sentence pauses run 0.5-1 s, so a shorter hold will sometimes end a turn early: TalkProvider's continuation safety net
 * (lib/talk/continuation.ts) cancels the in-flight turn and merges the next utterance if the owner resumes before any reply audio plays.
 */
export const MIN_HOLD_MS = 600
/** Ceiling for an unfinished line ("and", "the", a trailing comma). Kept at the old value: waiting here is the cheap side of the error. */
export const OPEN_HOLD_MS = 1800
/** First quiet that starts a speculative transcript. Not the end of the turn. */
export const QUIET_MS = 80
const SHORT_WORDS = 12

// Words a sentence cannot end on: the speaker is mid-thought.
const OPEN = new Set(['and', 'but', 'so', 'because', 'or', 'if', 'the', 'a', 'an', 'to', 'of', 'with', 'that', 'which', 'then', 'when', 'for', 'in', 'on', 'at', 'my', 'your', 'is', 'are', 'um', 'uh', 'like', 'also', 'plus', 'about'])

export type Completeness = 'unknown' | 'complete' | 'open' | 'neutral'
export function completeness(text?: string): Completeness {
  const t = text?.trim()
  if (!t) return 'unknown'
  if (/(\.\.\.|…|[,;:—-])$/.test(t)) return 'open'
  if (/[.!?]["')\]]*$/.test(t)) return 'complete'
  const last = /([A-Za-z']+)$/.exec(t)?.[1]?.toLowerCase()
  return last && OPEN.has(last) ? 'open' : 'neutral'
}

const wordsOf = (text?: string) => (text?.trim() ? text.trim().split(/\s+/).length : 0)

/** A phrase we can answer early. Trailing-off lines and long unfinished ones wait. */
export function canSpeculate(text?: string): boolean {
  const c = completeness(text)
  if (c !== 'complete' && c !== 'neutral') return false
  const n = wordsOf(text)
  return n >= 2 && n <= SHORT_WORDS
}

export function holdFor(o: HoldInput): number {
  const min = o.minMs ?? MIN_HOLD_MS
  const max = Math.max(o.maxMs, OPEN_HOLD_MS)
  const n = wordsOf(o.text)
  let ms: number
  switch (completeness(o.text)) {
    case 'complete': ms = min; break
    case 'open': ms = max; break
    // Mid-thought wording: the longer the utterance so far, the more pause it is given.
    case 'neutral': ms = min + Math.min(n * 40, 600); break
    default: ms = Math.round((min + max) / 2)
  }
  if (o.tailDrop && ms > min) ms -= 100
  return Math.min(max, Math.max(min, ms))
}

/**
 * End of speech to first audio. A finished phrase starts the model when the speculative transcript returns;
 * playback still waits for the hold, and an open line does not start early.
 */
export function firstAudioMs(o: { text?: string; maxMs: number; sttMs: number; ttftMs: number; ttsMs: number; tailDrop?: boolean }): number {
  const hold = holdFor({ text: o.text, maxMs: o.maxMs, tailDrop: o.tailDrop })
  const sttReady = QUIET_MS + o.sttMs
  const start = canSpeculate(o.text) ? Math.min(hold, sttReady) : Math.max(hold, sttReady)
  return Math.max(hold, start + o.ttftMs + o.ttsMs)
}
