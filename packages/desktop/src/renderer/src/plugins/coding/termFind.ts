export interface TermMatch { row: number; col: number; len: number }

/** Every case-insensitive match of `q` in the buffer's rows, oldest first (a match never spans rows). */
export function findInRows(rows: readonly string[], q: string): TermMatch[] {
  const out: TermMatch[] = []
  if (!q) return out
  const n = q.toLowerCase()
  rows.forEach((r, row) => {
    const l = r.toLowerCase()
    for (let at = l.indexOf(n); at >= 0; at = l.indexOf(n, at + n.length)) out.push({ row, col: at, len: n.length })
  })
  return out
}

/** Which match to show: `newest` (a fresh search starts at the end), `keep` (output arrived: stay on the same one, else the newest), or a step with wrap-around. */
export function pickMatch(count: number, cur: number, mode: 'newest' | 'keep' | 'next' | 'prev'): number {
  if (!count) return -1
  if (mode === 'newest') return count - 1
  if (mode === 'keep') return cur >= 0 && cur < count ? cur : count - 1
  return (cur + (mode === 'next' ? 1 : -1) + count) % count
}
