import type { Transcriber } from '@boathouse/protocol'

/**
 * Which recognizer takes this turn. Picked fresh every turn: the owner's choice when it is up, else the other one,
 * so a dropped live socket falls back to on-device Apple speech and the next turn returns to live once it reconnects.
 * null: neither is up (the caller uses the file transcription path).
 */
export function pickTranscriber(choice: Transcriber | undefined, liveUp: boolean, appleUp: boolean): Transcriber | null {
  const want = choice ?? 'live'
  const up = (t: Transcriber) => (t === 'live' ? liveUp : appleUp)
  if (up(want)) return want
  const other: Transcriber = want === 'live' ? 'apple' : 'live'
  return up(other) ? other : null
}

/** Delay before reopening a dropped live socket: 1s, 2s, 4s … capped at 30s. */
export const liveRetryMs = (attempt: number) => Math.min(30_000, 1000 * 2 ** Math.max(0, attempt))
