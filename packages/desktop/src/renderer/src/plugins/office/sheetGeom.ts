import { localeTag } from '../../../../shared/i18n'
// Pure grid maths: offsets, hit testing, keyboard jumps, selection statistics. No DOM, so it is unit tested under node.

/** Prefix sums of `n` sizes: pos[i] is where item i starts, pos[n] the total. */
export function prefixSums(n: number, size: (i: number) => number): Float64Array {
  const pos = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) pos[i + 1] = pos[i]! + size(i)
  return pos
}

/** First index i in [lo, hi) whose end (pos[i + 1]) lies past x: the item under the coordinate x. */
export function firstAfter(pos: Float64Array, x: number, lo: number, hi: number): number {
  let a = lo, b = hi
  while (a < b) { const m = (a + b) >> 1; if (pos[m + 1]! > x) b = m; else a = m + 1 }
  return a
}

/**
 * The window of items to draw in one axis. `frozen` leading items never scroll; the rest start at the item under `scroll` (measured past the frozen block)
 * and run until `room` pixels are filled, plus `overscan` extra items each side so a fast scroll never shows a gap.
 */
export function visibleWindow(pos: Float64Array, n: number, frozen: number, scroll: number, room: number, overscan = 2, cap = 600): { first: number; last: number } {
  const fSize = pos[frozen]!
  const first = Math.max(frozen, firstAfter(pos, fSize + scroll, frozen, n) - overscan)
  let last = firstAfter(pos, fSize + scroll + room, frozen, n) + overscan
  last = Math.min(n - 1, last, first + cap)
  return { first, last: Math.max(first, last) }
}

/** The index under a pixel offset `px` from the start of the grid body (past the header), given the scroll and frozen block. */
export function hitIndex(pos: Float64Array, n: number, frozen: number, scroll: number, px: number): number {
  const fSize = pos[frozen]!
  if (px < fSize) return Math.max(0, Math.min(frozen - 1, firstAfter(pos, px, 0, frozen)))
  return Math.min(n - 1, firstAfter(pos, px + scroll, frozen, n))
}

export interface Rect { r0: number; c0: number; r1: number; c1: number }
export const rectOf = (a: { r: number; c: number }, b: { r: number; c: number }): Rect => ({ r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) })

/**
 * Ctrl+Arrow: Excel's jump to the edge of a data block. From a filled cell with a filled neighbour, to the last filled cell of the run;
 * otherwise to the next filled cell, or the sheet edge.
 */
export function ctrlJump(filled: (r: number, c: number) => boolean, r: number, c: number, dr: number, dc: number, maxR: number, maxC: number): { r: number; c: number } {
  const inb = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr <= maxR && cc <= maxC
  let rr = r + dr, cc = c + dc
  if (!inb(rr, cc)) return { r, c }
  if (filled(r, c) && filled(rr, cc)) {
    while (inb(rr + dr, cc + dc) && filled(rr + dr, cc + dc)) { rr += dr; cc += dc }
    return { r: rr, c: cc }
  }
  while (inb(rr, cc) && !filled(rr, cc)) { rr += dr; cc += dc }
  if (!inb(rr, cc)) return { r: Math.max(0, Math.min(maxR, rr - dr)), c: Math.max(0, Math.min(maxC, cc - dc)) }
  return { r: rr, c: cc }
}

export interface SelStats { count: number; numeric: number; sum: number; avg: number | null; min: number | null; max: number | null }
/** Sum, average and counts over the non-empty cells `each` visits (numbers are the numeric ones; count is every non-empty cell). */
export function selectionStats(each: (cb: (v: number | string | boolean | null | undefined, isNumber: boolean) => void) => void): SelStats {
  let count = 0, numeric = 0, sum = 0, min = Infinity, max = -Infinity
  each((v, isNumber) => {
    if (v === undefined || v === null || v === '') return
    count++
    if (isNumber && typeof v === 'number' && Number.isFinite(v)) { numeric++; sum += v; if (v < min) min = v; if (v > max) max = v }
  })
  return { count, numeric, sum, avg: numeric ? sum / numeric : null, min: numeric ? min : null, max: numeric ? max : null }
}

/** A number as the status bar shows it: no float dust, thousands separators. */
export function fmtStat(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  return Number(n.toPrecision(12)).toLocaleString(localeTag(), { maximumFractionDigits: 6 })
}

/** Cells as tab-separated text (rows on lines), the way Excel and Sheets paste. Cells with a tab, newline or quote are quoted. */
export function toTsv(r: Rect, text: (r: number, c: number) => string): string {
  const lines: string[] = []
  for (let r_ = r.r0; r_ <= r.r1; r_++) {
    const cells: string[] = []
    for (let c = r.c0; c <= r.c1; c++) {
      const t = text(r_, c)
      cells.push(/[\t\n\r"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)
    }
    lines.push(cells.join('\t'))
  }
  return lines.join('\n')
}
