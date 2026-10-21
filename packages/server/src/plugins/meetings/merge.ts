import type { MeetingSegment } from '@grokbot/protocol'

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean)

/** Sorted by t0 (then `them` before `me`); a `me` segment within 5 s of a `them` one sharing >80% of its words is speaker bleed and dropped. ponytail: word overlap, not acoustic echo cancellation. */
export function mergeSegments(segs: MeetingSegment[]): MeetingSegment[] {
  const them = segs.filter((s) => s.track === 'them').map((s) => ({ t0: s.t0, w: new Set(words(s.text)) }))
  const keep = segs.filter((s) => {
    if (s.track !== 'me') return true
    const w = words(s.text)
    if (!w.length) return true
    return !them.some((t) => Math.abs(t.t0 - s.t0) <= 5000 && w.filter((x) => t.w.has(x)).length / w.length > 0.8)
  })
  return keep.sort((a, b) => a.t0 - b.t0 || (a.track === b.track ? a.seq - b.seq : a.track === 'them' ? -1 : 1))
}

const mmss = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
export const lineOf = (s: MeetingSegment): string => `[${mmss(s.t0)}] ${s.track === 'me' ? 'Me' : 'Them'}: ${s.text}`
