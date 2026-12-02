import * as XLSX from 'xlsx'
import type { BigSheet } from './bigSheet'
import { cellAt, shown, type SheetM } from './sheetModel'
import type { CfCell, CfEnv } from './sheetCond'

/** What the grid reads a sheet through: SheetJS's sparse object for ordinary sheets, the typed-array store for huge ones. */
export interface SheetSource {
  rows: number
  cols: number
  get(r: number, c: number): XLSX.CellObject | undefined
  style(r: number, c: number): number
  /** The non-empty cells of a range. */
  each(r0: number, c0: number, r1: number, c1: number, cb: (r: number, c: number, cell: XLSX.CellObject) => void): void
  /** Width in px (0 hidden) or row height in px (0 hidden), when the file sets one. */
  colW(c: number): number | undefined
  rowH(r: number): number | undefined
  merges: XLSX.Range[]
}

const addr = (r: number, c: number) => XLSX.utils.encode_cell({ r, c })

export function smallSource(ws: XLSX.WorkSheet, sm: SheetM, rows: number, cols: number): SheetSource {
  const cw = ws['!cols'] as XLSX.ColInfo[] | undefined, rh = ws['!rows'] as XLSX.RowInfo[] | undefined
  return {
    rows, cols,
    get: (r, c) => cellAt(ws, addr(r, c)),
    style: (r, c) => sm.styleOf.get(addr(r, c)) ?? 0,
    each(r0, c0, r1, c1, cb) {
      const area = (Math.min(r1, rows - 1) - r0 + 1) * (Math.min(c1, cols - 1) - c0 + 1)
      if (area <= 50_000) {
        for (let r = r0; r <= Math.min(r1, rows - 1); r++) for (let c = c0; c <= Math.min(c1, cols - 1); c++) { const x = cellAt(ws, addr(r, c)); if (x && x.v !== undefined && x.v !== null) cb(r, c, x) }
        return
      }
      for (const k of Object.keys(ws)) {
        if (k[0] === '!') continue
        const p = XLSX.utils.decode_cell(k)
        if (p.r >= r0 && p.r <= r1 && p.c >= c0 && p.c <= c1) { const x = ws[k] as XLSX.CellObject; if (x.v !== undefined && x.v !== null) cb(p.r, p.c, x) }
      }
    },
    colW: (c) => { const i = cw?.[c]; return i?.hidden ? 0 : i?.width ? Math.round(i.width * 7) : i?.wch ? Math.round(i.wch * 7 + 5) : i?.wpx },  // SheetJS's own wpx assumes a 6px digit,
    rowH: (r) => { const i = rh?.[r]; return i?.hidden ? 0 : i?.hpt ? Math.round(i.hpt * 4 / 3) : undefined },  // its hpx is just the points,
    merges: ((ws['!merges'] ?? []) as XLSX.Range[]),
  }
}

export function bigSource(b: BigSheet): SheetSource {
  return {
    rows: b.rows, cols: b.cols,
    get: (r, c) => b.get(r, c), style: (r, c) => b.style(r, c), each: (...a) => b.each(...a),
    colW: (c) => b.colInfo.get(c), rowH: (r) => b.rowInfo.get(r),
    merges: b.merges,
  }
}

/** The conditional-format engine's view of a source. */
export function cfEnv(src: SheetSource, big?: BigSheet): CfEnv {
  const view = (x: XLSX.CellObject | undefined): CfCell => {
    if (!x || x.v === undefined || x.v === null || x.v === '') return { blank: true }
    if (x.t === 'n') return { n: Number(x.v), blank: false }
    return { s: shown(x), blank: false, err: x.t === 'e' }
  }
  return {
    rows: src.rows, cols: src.cols,
    cell: (r, c) => view(src.get(r, c)),
    each(r0, c0, r1, c1, cb) {
      if (big) { big.eachNumber(r0, c0, r1, c1, (r, c, n) => cb(r, c, { n, blank: false })); return } // numbers only: statistics over millions of cells must not build cell objects
      src.each(r0, c0, r1, c1, (r, c, x) => cb(r, c, view(x)))
    },
  }
}
