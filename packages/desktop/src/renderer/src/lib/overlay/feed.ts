// Pure helpers for the assist overlay: question detection, SSE parsing, rate limit, compact line.
import { looksLikeQuestion, type MeetingAssistEvent, type MeetingSegment } from '@boathouse/protocol'

/** New `them` questions in transcript order; the caller adds their ids to `seen`. */
export const newQuestions = (segments: MeetingSegment[], seen: Set<string>): MeetingSegment[] =>
  segments.filter((s) => s.track === 'them' && !seen.has(s.id) && looksLikeQuestion(s.text))

/** New `them` lines the regex did not flag: candidates for the local indirect-question check. */
export const newOthers = (segments: MeetingSegment[], seen: Set<string>): MeetingSegment[] =>
  segments.filter((s) => s.track === 'them' && !seen.has(s.id) && !looksLikeQuestion(s.text))

/** The question plus the `them` line right before it when that was within 20 s (questions often span two chunks). */
export function questionText(segments: MeetingSegment[], seg: MeetingSegment): string {
  const prev = segments.filter((s) => s.track === 'them' && s.t0 < seg.t0).sort((a, b) => b.t0 - a.t0)[0]
  return `${prev && seg.t0 - (prev.t1 ?? prev.t0) <= 20_000 ? prev.text + ' ' : ''}${seg.text}`.trim()
}

/** Complete `data:` events in the buffer, plus the unparsed tail to prepend to the next read. */
export function parseSse<T = MeetingAssistEvent>(buffer: string): { events: T[]; rest: string } {
  const parts = buffer.split(/\r?\n\r?\n/)
  const rest = parts.pop() ?? ''
  const events: T[] = []
  for (const p of parts) {
    const data = p.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
    if (!data) continue
    try { events.push(JSON.parse(data) as T) } catch { /* not ours */ }
  }
  return { events, rest }
}

/** True when allowed; allowing claims the slot. `release()` gives it back (a vetoed question should not block the next real one). */
export function rateLimiter(ms: number, now: () => number = Date.now): (() => boolean) & { release(): void } {
  let last = -Infinity
  return Object.assign(() => { const t = now(); if (t - last < ms) return false; last = t; return true }, { release: () => { last = -Infinity } })
}

export const firstLine = (markdown: string): string =>
  (markdown.split('\n').map((l) => l.replace(/^\s*(?:[-*]\s+|#+\s*)/, '').trim()).find(Boolean) ?? '').slice(0, 120)

/** Footer line: says which way the panel is going to screen shares. */
export const shareNote = (hideFromShare: boolean): string => (hideFromShare ? 'Hidden from screen share' : 'Visible in screen shares.')
