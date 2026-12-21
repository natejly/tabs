import type { Row } from './model'

/** One mark on the turn rail: an owner message, with the start of the reply under it for the hover card. */
export type TurnMark = { seq: number; prompt: string; reply: string }
const cut = (s: string, n: number): string => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one }

/** The rail's marks (T3's timeline minimap): one per sent owner message, in order. */
export function turnMarks(rows: readonly Row[]): TurnMark[] {
  const out: TurnMark[] = []
  for (const r of rows) {
    if (r.kind === 'owner' && !r.queued && !r.cmd) out.push({ seq: r.seq, prompt: cut(r.text, 160), reply: '' })
    else if (r.kind === 'text' && out.length && !out.at(-1)!.reply) out.at(-1)!.reply = cut(r.text, 200)
  }
  return out
}

/** The mark under a pointer at `frac` (0 at the top of the rail, 1 at the foot). */
export const markAt = (n: number, frac: number): number => Math.max(0, Math.min(n - 1, Math.floor(frac * n)))
/** The mark the view is on: the last owner message whose top is at or above the viewport top (plus a little slack). */
export function activeMark(tops: readonly number[]): number { let a = 0; tops.forEach((t, i) => { if (t <= 8) a = i }); return a }
