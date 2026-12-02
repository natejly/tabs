// Find and replace over plain text (pure, unit-tested). Case-insensitive unless `cs`.
export interface Range { from: number; to: number }

export function findMatches(text: string, q: string, cs = false): Range[] {
  if (!q) return []
  const hay = cs ? text : text.toLowerCase(), needle = cs ? q : q.toLowerCase()
  if (hay.length !== text.length) return findMatches(text, q, true) // lowercasing changed offsets (rare Unicode): fall back to exact
  const out: Range[] = []
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push({ from: i, to: i + needle.length })
  return out
}
/** Replace one match. */
export const replaceAt = (text: string, m: Range, r: string): string => text.slice(0, m.from) + r + text.slice(m.to)
export const replaceAll = (text: string, q: string, r: string, cs = false): { text: string; n: number } => {
  const ms = findMatches(text, q, cs)
  let out = '', at = 0
  for (const m of ms) { out += text.slice(at, m.from) + r; at = m.to }
  return { text: out + text.slice(at), n: ms.length }
}
/** The index after stepping `d` (1 or -1) through `n` matches, wrapping; -1 when there are none. */
export const step = (cur: number, d: 1 | -1, n: number): number => (n ? (((cur + d) % n) + n) % n : -1)
