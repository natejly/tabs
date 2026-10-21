/** Rows to render for a fixed-height-row table: the visible window plus `overscan` on each side, clamped. */
export function visibleRows(o: { scrollTop: number; height: number; rowH: number; total: number; overscan?: number }): { start: number; end: number } {
  const ov = o.overscan ?? 8
  const top = Math.min(Math.max(0, o.scrollTop), Math.max(0, o.total * o.rowH - o.height))
  const end = Math.min(o.total, Math.ceil((top + o.height) / o.rowH) + ov)
  return { start: Math.max(0, Math.floor(top / o.rowH) - ov), end }
}
export const rowsHeight = (total: number, rowH: number): number => total * rowH
