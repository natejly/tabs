/** Rows to render for a fixed-height-row table: the visible window plus `overscan` on each side, clamped. */
export function visibleRows(o: { scrollTop: number; height: number; rowH: number; total: number; overscan?: number }): { start: number; end: number } {
  const ov = o.overscan ?? 8
  const top = Math.min(Math.max(0, o.scrollTop), Math.max(0, o.total * o.rowH - o.height))
  const end = Math.min(o.total, Math.ceil((top + o.height) / o.rowH) + ov)
  return { start: Math.max(0, Math.floor(top / o.rowH) - ov), end }
}
export const rowsHeight = (total: number, rowH: number): number => total * rowH

/** A1-style address of a zero-based row and column (col 27 = AB). */
export function cellAddress(row: number, col: number): string {
  let s = ''
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return `${s}${row + 1}`
}
