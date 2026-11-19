/** Per-turn latency from the owner's actual end of speech. All times are `now()` ms; the first mark of each kind per turn wins. */
export interface TurnLatency {
  /** onUtterance fired: the end-of-turn hold is done. */
  toEndpoint?: number; toTranscript?: number
  /** The voiceTurn request was issued, or the speculative turn taken. */
  toSent?: number
  /** True when the speculative turn was taken (the model started before the hold ended). */
  specHit?: boolean
  toFirstToken?: number
  /** First TTS chunk enqueued. */
  toFirstChunk?: number
  toFirstAudio?: number
}
export type Mark = 'endpoint' | 'transcript' | 'sent' | 'token' | 'chunk' | 'audio'
const KEY = { endpoint: 'toEndpoint', transcript: 'toTranscript', sent: 'toSent', token: 'toFirstToken', chunk: 'toFirstChunk', audio: 'toFirstAudio' } as const

export function createLatencyTracker(now: () => number = Date.now) {
  let t0: number | null = null
  let cur: TurnLatency = {}
  let reported = true
  return {
    /** The owner stopped speaking `agoMs` ago. Returns the previous turn if it was never reported (it ended without audio). */
    speechEnded(agoMs = 0): TurnLatency | null {
      const prev = !reported && t0 !== null ? cur : null
      t0 = now() - agoMs; cur = {}; reported = false
      return prev
    },
    mark(m: Mark, spec?: boolean): TurnLatency | null {
      if (t0 === null) return null
      const key = KEY[m]
      if (cur[key] !== undefined) return null
      cur = { ...cur, [key]: Math.max(0, now() - t0), ...(spec !== undefined ? { specHit: spec } : {}) }
      return cur
    },
    /** The turn's marks, once. Null if already reported or no turn. */
    report(): TurnLatency | null {
      if (reported || t0 === null) return null
      reported = true
      return cur
    },
    get current(): TurnLatency { return cur },
  }
}
const s = (v?: number) => (v === undefined ? '-' : `${(v / 1000).toFixed(1)}s`)
export const fmtLatency = (l: TurnLatency): string =>
  `hold ${s(l.toEndpoint)} · STT ${s(l.toTranscript)} · sent ${s(l.toSent)}${l.specHit === undefined ? '' : l.specHit ? ' (spec)' : ' (cold)'} · token ${s(l.toFirstToken)} · chunk ${s(l.toFirstChunk)} · audio ${s(l.toFirstAudio)}`
