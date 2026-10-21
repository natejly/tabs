/** Per-turn latency, for the Tweaker mode HUD. All times are `now()` ms; the first mark of each kind per turn wins. */
export interface TurnLatency { toTranscript?: number; toFirstToken?: number; toFirstAudio?: number }
export type Mark = 'transcript' | 'token' | 'audio'

export function createLatencyTracker(now: () => number = Date.now) {
  let t0: number | null = null
  let cur: TurnLatency = {}
  return {
    /** The owner stopped speaking `agoMs` ago. */
    speechEnded(agoMs = 0): void { t0 = now() - agoMs; cur = {} },
    mark(m: Mark): TurnLatency | null {
      if (t0 === null) return null
      const key = m === 'transcript' ? 'toTranscript' : m === 'token' ? 'toFirstToken' : 'toFirstAudio'
      if (cur[key] !== undefined) return null
      cur = { ...cur, [key]: Math.max(0, now() - t0) }
      return cur
    },
    get current(): TurnLatency { return cur },
  }
}
export const fmtLatency = (l: TurnLatency): string =>
  [['STT', l.toTranscript], ['token', l.toFirstToken], ['audio', l.toFirstAudio]].map(([k, v]) => `${k} ${v === undefined ? '-' : `${((v as number) / 1000).toFixed(1)}s`}`).join(' · ')
