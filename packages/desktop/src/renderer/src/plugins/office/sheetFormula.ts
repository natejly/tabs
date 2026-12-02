import * as XLSX from 'xlsx'
// @ts-ignore fast-formula-parser ships no types
import FormulaParser from 'fast-formula-parser'

type Val = string | number | boolean | null | undefined | { error?: string }
const isErr = (v: unknown): v is { error: string } => !!v && typeof v === 'object' && typeof (v as { error?: unknown }).error === 'string'

/** The raw value other formulas see for a stored cell. */
function cellValue(c: XLSX.CellObject | undefined): Val {
  if (!c || c.v === undefined || c.v === null) return null
  if (c.t === 'e') return new FormulaParser.FormulaError(String(c.w ?? '#VALUE!'))
  return c.v as Val
}

export interface RecalcResult {
  /** `${sheet}\u0000${addr}` of every formula cell whose cached value changed. */
  changed: Set<string>
  /** Formula cells the engine could not evaluate (unknown function, parse error): their old cached value is kept. */
  stale: Set<string>
}

export const key = (sheet: string, addr: string) => `${sheet}\u0000${addr}`

/**
 * Evaluates every formula cell of the workbook (lazily, dependencies first, cycles guarded) and writes the results back as cached values.
 * Cells the engine can't evaluate keep their old cached value and are reported in `stale`. Capped so a huge workbook can't freeze the window.
 */
export function recalc(wb: XLSX.WorkBook, cap = 50_000): RecalcResult {
  const changed = new Set<string>(), stale = new Set<string>()
  const done = new Map<string, Val>(), busy = new Set<string>()
  let n = 0
  const sheetOf = (name: string) => wb.Sheets[name]
  const parser: { parse(f: string, pos: { sheet: string; row: number; col: number }): unknown } = new FormulaParser({
    onCell: ({ sheet, row, col }: { sheet: string; row: number; col: number }) => get(sheet, XLSX.utils.encode_cell({ r: row - 1, c: col - 1 })),
    onRange: ({ sheet, from, to }: { sheet: string; from: { row: number; col: number }; to: { row: number; col: number } }) => {
      const out: Val[][] = []
      for (let r = from.row; r <= to.row; r++) {
        const line: Val[] = []
        for (let c = from.col; c <= to.col; c++) line.push(get(sheet, XLSX.utils.encode_cell({ r: r - 1, c: c - 1 })))
        out.push(line)
      }
      return out
    },
  })
  function get(sheet: string, addr: string): Val {
    const ws = sheetOf(sheet)
    const cell = ws?.[addr] as XLSX.CellObject | undefined
    if (!cell?.f) return cellValue(cell)
    const k = key(sheet, addr)
    if (done.has(k)) return done.get(k)
    if (busy.has(k)) return new FormulaParser.FormulaError('#REF!')
    busy.add(k)
    const v = evalCell(sheet, addr, cell)
    busy.delete(k)
    done.set(k, v)
    return v
  }
  function evalCell(sheet: string, addr: string, cell: XLSX.CellObject): Val {
    if (++n > cap) { stale.add(key(sheet, addr)); return cellValue(cell) }
    const { r, c } = XLSX.utils.decode_cell(addr)
    let out: unknown
    try { out = parser.parse(String(cell.f), { sheet, row: r + 1, col: c + 1 }) } catch { stale.add(key(sheet, addr)); return cellValue(cell) }
    if (Array.isArray(out)) out = Array.isArray(out[0]) ? out[0][0] : out[0] // a range result shows its first cell
    if (isErr(out) && /^#(NAME\?|N\/IMPL)/.test(out.error)) { stale.add(key(sheet, addr)); return cellValue(cell) } // a function we lack, not a real #NAME? of the sheet
    const prevV = cell.v, prevT = cell.t
    const next = coerce(out)
    // Engine rounding noise must not rewrite a value Excel already cached.
    if (typeof prevV === 'number' && next.t === 'n' && prevT === 'n' && Math.abs(prevV - (next.v as number)) <= 1e-9 * Math.max(1, Math.abs(prevV))) return prevV
    cell.t = next.t; cell.v = next.v as never
    delete cell.w
    cell.w = XLSX.utils.format_cell(cell)
    if (prevV !== cell.v || prevT !== cell.t) changed.add(key(sheet, addr))
    return isErr(out) ? out as Val : (next.v as Val)
  }
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    for (const addr of Object.keys(ws)) if (addr[0] !== '!' && (ws[addr] as XLSX.CellObject | undefined)?.f) get(name, addr)
  }
  return { changed, stale }
}

function coerce(out: unknown): { t: 'n' | 's' | 'b' | 'e'; v: number | string | boolean } {
  if (isErr(out)) return { t: 'e', v: errCode(out.error) }
  if (typeof out === 'number') return Number.isFinite(out) ? { t: 'n', v: out } : { t: 'e', v: 0x24 }
  if (typeof out === 'boolean') return { t: 'b', v: out }
  if (out === null || out === undefined) return { t: 'n', v: 0 }
  return { t: 's', v: String(out) }
}
const CODES: Record<string, number> = { '#NULL!': 0, '#DIV/0!': 7, '#VALUE!': 15, '#REF!': 23, '#NAME?': 29, '#NUM!': 36, '#N/A': 42 }
const errCode = (e: string) => CODES[e] ?? 15

// ---- keeping formulas right when rows/columns move ----

const REF = /(?<![A-Za-z0-9_.!'])((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Z]{1,3})(\$?)(\d+)(?::(\$?)([A-Z]{1,3})(\$?)(\d+))?(?![A-Za-z0-9_(])/g

export interface Shift { sheet: string; axis: 'row' | 'col'; at: number; /** +n inserts n before `at`, -n deletes n from `at`. */ by: number }

/** Rewrites the A1 references in `formula` (written on `host`) that point into `shift.sheet`. Deleted targets become #REF!. String literals are left alone. */
export function shiftFormula(formula: string, host: string, shift: Shift): string {
  return formula.split(/("(?:[^"]|"")*")/).map((part, i) => (i % 2 ? part : part.replace(REF, (m, sh: string | undefined, d1: string, c1: string, d2: string, r1: string, d3?: string, c2?: string, d4?: string, r2?: string) => {
    const target = sh ? sh.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'") : host
    if (target !== shift.sheet) return m
    const one = (idx: number, isEnd: boolean): number | null => {
      if (idx < shift.at) return idx
      if (shift.by > 0) return idx + shift.by
      const gone = -shift.by
      if (idx >= shift.at + gone) return idx - gone
      return isEnd ? shift.at - 1 : shift.at // inside the deleted band: ranges shrink, a lone ref dies
    }
    const colN = (s: string) => XLSX.utils.decode_col(s)
    const a = { r: Number(r1) - 1, c: colN(c1) }
    const b = c2 ? { r: Number(r2) - 1, c: colN(c2) } : undefined
    const mv = (p: { r: number; c: number }, end: boolean) => (shift.axis === 'row' ? one(p.r, end) : one(p.c, end))
    if (!b) {
      const v = mv(a, false)
      if (v === null || (shift.by < 0 && (shift.axis === 'row' ? a.r : a.c) >= shift.at && (shift.axis === 'row' ? a.r : a.c) < shift.at - shift.by)) return '#REF!'
      const n = shift.axis === 'row' ? { ...a, r: v } : { ...a, c: v }
      return `${sh ?? ''}${d1}${XLSX.utils.encode_col(n.c)}${d2}${n.r + 1}`
    }
    const lo = shift.axis === 'row' ? a.r : a.c, hi = shift.axis === 'row' ? b.r : b.c
    if (shift.by < 0 && lo >= shift.at && hi < shift.at - shift.by) return '#REF!' // the whole range was deleted
    const va = mv(a, false)!, vb = mv(b, true)!
    const A = shift.axis === 'row' ? { ...a, r: va } : { ...a, c: va }
    const B = shift.axis === 'row' ? { ...b, r: Math.max(vb, va) } : { ...b, c: Math.max(vb, va) }
    return `${sh ?? ''}${d1}${XLSX.utils.encode_col(A.c)}${d2}${A.r + 1}:${d3 ?? ''}${XLSX.utils.encode_col(B.c)}${d4 ?? ''}${B.r + 1}`
  }))).join('')
}

/** `Old!A1` and `'Old'!A1` become the new sheet name. */
export function renameInFormula(formula: string, from: string, to: string): string {
  const q = (n: string) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`)
  return formula.split(/("(?:[^"]|"")*")/).map((p, i) => (i % 2 ? p : p.split(`'${from.replace(/'/g, "''")}'!`).join(`${q(to)}!`).split(`${from}!`).join(`${q(to)}!`))).join('')
}
