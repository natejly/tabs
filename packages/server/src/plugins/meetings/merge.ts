import type { MeetingSegment } from '@boathouse/protocol'

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean)

/** Longest common contiguous run of `a` words inside `b`: its start in `a` and length. */
function longestRun(a: string[], b: string[]): { at: number; len: number } {
  let best = { at: 0, len: 0 }
  let prev = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0)
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] !== b[j - 1]) continue
      cur[j] = prev[j - 1]! + 1
      if (cur[j]! > best.len) best = { at: i - cur[j]!, len: cur[j]! }
    }
    prev = cur
  }
  return best
}

const near = (a: MeetingSegment, b: MeetingSegment) => Math.abs(a.t0 - b.t0) <= 5000 || (a.t1 !== undefined && b.t1 !== undefined && a.t0 < b.t1 && b.t0 < a.t1)

/** Sorted by t0 (then `them` before `me`). Speaker bleed: a `me` segment overlapping a `them` one (within 5 s, or by t0..t1) loses its longest common word run: dropped when the run is >=3 words and >60% of its words (a short "yes" survives), cut out when it is >=4 words. ponytail: word overlap, not acoustic echo cancellation. */
export function mergeSegments(segs: MeetingSegment[]): MeetingSegment[] {
  const them = segs.filter((s) => s.track === 'them').map((s) => ({ s, w: words(s.text) }))
  const keep = segs.flatMap((s) => {
    if (s.track !== 'me') return [s]
    let toks = s.text.split(/\s+/).filter(Boolean) // cut on the original tokens so casing and punctuation survive
    if (!words(s.text).length) return [s]
    for (const t of them) {
      if (!near(s, t.s)) continue
      const w = words(toks.join(' '))
      if (!w.length) break
      const run = longestRun(w, t.w)
      if (run.len >= 3 && run.len / w.length > 0.6) return []
      if (run.len < 4) continue
      // words() can split one token in two (e.g. "a-b"), so map word positions back to tokens
      const per = toks.map((k) => words(k).length)
      let from = 0, acc = 0
      while (from < toks.length && acc + per[from]! <= run.at) acc += per[from++]!
      let to = from
      while (to < toks.length && acc < run.at + run.len) acc += per[to++]!
      toks = [...toks.slice(0, from), ...toks.slice(to)]
    }
    return toks.length ? [{ ...s, text: toks.join(' ') }] : []
  })
  return keep.sort((a, b) => a.t0 - b.t0 || (a.track === b.track ? a.seq - b.seq : a.track === 'them' ? -1 : 1))
}

const mmss = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
/** A transcript reference the UI opens at that spot. */
export const tlink = (meetingId: string, ms: number) => `[${mmss(ms)}](meeting:${meetingId}?t=${ms})`
const hms = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/
/** Rewrite bare `[mm:ss]` / `[h:mm:ss]` (not already followed by `(`) into transcript links. */
export const linkTimes = (md: string, meetingId: string): string =>
  md.replace(/(`+)[\s\S]*?\1|\[(\d+:\d{2}(?::\d{2})?)\](?!\()/g, (all, _f: string, t?: string) => {
    if (!t) return all // inside a code span
    const [, h, m, s] = hms.exec(t) ?? []
    return m === undefined ? all : tlink(meetingId, ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000)
  })
export const lineOf = (s: MeetingSegment, names: Record<string, string> = {}): string => `[${mmss(s.t0)}] ${s.track === 'me' ? 'Me' : (s.speaker && names[s.speaker]) || 'Them'}: ${s.text}`
