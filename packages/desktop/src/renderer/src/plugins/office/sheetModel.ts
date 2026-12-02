import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { key, recalc, renameInFormula, shiftFormula, type Shift } from './sheetFormula'
import { BigSheet, parseSharedStrings } from './bigSheet'
import type { CfBlock } from './sheetCond'
import { readStyleParts, type Dxf, type Look, type SheetExtras } from './sheetStyles'
import { patchXlsx, PatchUnsupported, sheetPaths, type CellPatch, type PatchValue } from './xlsxPatch'

export const MAX_BYTES = 25 * 1024 * 1024
export const REWRITE_NOTE = 'Adding or removing rows, columns or sheets rewrites the workbook: cell styling, charts and images may be simplified. Every save is a new version, so you can restore the earlier one from History.'

export interface SheetM {
  name: string; hidden: boolean; styleOf: Map<string, number>; frozen?: { rows: number; cols: number }
  tab?: string; grid: boolean; defaultW?: number; defaultH?: number; colStyle: Map<number, number>; cf: CfBlock[]
  drawings?: { charts: number; images: number }
  /** A sheet too big for SheetJS: read by the streaming reader, view only. */
  big?: BigSheet
}
export interface Model {
  wb: XLSX.WorkBook
  sheets: SheetM[]
  looks: Look[]
  dxfs: Dxf[]
  /** The workbook's default font (the grid's base). */
  base: { name?: string; size?: number }
  original: Uint8Array
  editable: boolean
  /** A row/column/sheet change happened: the save rewrites the workbook instead of patching it. */
  structural: boolean
  /** Cells the owner typed into, patched in place on save. */
  touched: Map<string, { sheet: string; addr: string }>
  /** Formula cells whose cached value moved because of an edit. */
  moved: Set<string>
  /** Formulas the engine couldn't evaluate: their value is the old cached one. */
  stale: Set<string>
}

export const cellAt = (ws: XLSX.WorkSheet | undefined, addr: string): XLSX.CellObject | undefined => ws?.[addr] as XLSX.CellObject | undefined
export const shown = (c: XLSX.CellObject | undefined): string => (c === undefined || c.v === undefined || c.v === null ? '' : c.w ?? XLSX.utils.format_cell(c))

/** A sheet part bigger than this (uncompressed) goes to the streaming reader. */
export const BIG_SHEET_BYTES = 6 * 1024 * 1024

const plain = (n: string): SheetM => ({ name: n, hidden: false, styleOf: new Map(), grid: true, colStyle: new Map(), cf: [] })
const fromExtras = (n: string, hidden: boolean, x: SheetExtras | undefined): SheetM => ({ ...plain(n), hidden, ...(x ?? {}), styleOf: x?.styleOf ?? new Map() })

/** Parses a workbook. Throws a readable Error for a file we can't open or one that is too big. `bigBytes` is a seam for tests. */
export async function openModel(bytes: Uint8Array, name: string, bigBytes = BIG_SHEET_BYTES): Promise<Model> {
  if (bytes.byteLength > MAX_BYTES) throw new Error(`This workbook is ${(bytes.byteLength / 1048576).toFixed(0)} MB, too big to open here. Use Open in default app.`)
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  let zip: JSZip | undefined
  if (isZip) { try { zip = await JSZip.loadAsync(bytes) } catch { /* SheetJS reports it */ } }
  // Which sheets are huge: decided from the zip directory, before anything is parsed.
  const bigParts = new Map<string, string>()
  if (zip) {
    for (const [n, part] of await sheetPaths(zip)) {
      const size = (zip.file(part) as unknown as { _data?: { uncompressedSize?: number } } | null)?._data?.uncompressedSize ?? 0
      if (size > bigBytes) bigParts.set(n, part)
    }
  }
  let wb: XLSX.WorkBook
  try {
    const names = (XLSX.read(bytes, { type: 'array', bookSheets: true }) as XLSX.WorkBook).SheetNames
    const small = names.filter((n) => !bigParts.has(n))
    wb = XLSX.read(bytes, { type: 'array', cellStyles: true, cellFormula: true, cellNF: true, cellDates: false, ...(bigParts.size ? { sheets: small } : {}) })
    wb.SheetNames = names
    for (const n of bigParts.keys()) wb.Sheets[n] = XLSX.utils.aoa_to_sheet([[]])
  } catch (e) { throw new Error(`Couldn't read this workbook (${(e as Error).message})`) }
  const isXlsx = /\.xlsx$/i.test(name) && isZip && bigParts.size === 0 // xls, xlsb, xlsm, huge sheets and anything not a plain zip workbook open view-only
  let parts: Awaited<ReturnType<typeof readStyleParts>> | undefined
  if (zip) { try { parts = await readStyleParts(zip, new Set(bigParts.keys())) } catch { /* no styles: plain grid */ } }
  const hidden = wb.Workbook?.Sheets ?? []
  const sheets = wb.SheetNames.map((n, i): SheetM => fromExtras(n, !!hidden[i]?.Hidden, parts?.extras.get(n)))
  if (zip && bigParts.size) {
    const sstXml = await zip.file('xl/sharedStrings.xml')?.async('string')
    const sst = sstXml ? parseSharedStrings(sstXml) : []
    const first: Promise<void>[] = []
    for (const s of sheets) {
      const part = bigParts.get(s.name)
      if (!part) continue
      const big = new BigSheet(zip, part, sst, parts?.looks ?? [], parts?.theme ?? [])
      s.big = big
      first.push(big.ready)
      void big.ready.then(() => { if (big.facts) Object.assign(s, { frozen: big.facts.frozen, tab: big.facts.tab, grid: big.facts.grid, defaultW: big.facts.defaultW, defaultH: big.facts.defaultH, colStyle: big.facts.colStyle, cf: big.facts.cf }) })
      void big.loaded.then(() => { if (big.facts) Object.assign(s, { cf: big.facts.cf, drawings: big.facts.drawings }) })
    }
    await Promise.all(first)
  }
  const model: Model = { wb, sheets, looks: parts?.looks ?? [], dxfs: parts?.dxfs ?? [], base: parts?.base ?? {}, original: bytes, editable: isXlsx, structural: false, touched: new Map(), moved: new Set(), stale: new Set() }
  // Files written by libraries (openpyxl, xlsxwriter) carry formulas with no cached value: show computed values instead of blanks, as Excel does on open.
  if (!bigParts.size && wb.SheetNames.some((n) => Object.keys(wb.Sheets[n] ?? {}).some((a) => { const c = wb.Sheets[n]![a] as XLSX.CellObject; return a[0] !== '!' && c.f && (c.v === undefined || c.v === null || c.t === 'z') }))) runRecalc(model)
  return model
}

const dim = (ws: XLSX.WorkSheet) => (ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } })
export const sheetDims = (ws: XLSX.WorkSheet | undefined) => { const d = ws ? dim(ws) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } }; return { rows: d.e.r + 1, cols: d.e.c + 1 } }

/** A typed entry as the cell it becomes. `prev` keeps the number format of the cell it replaces. */
export function parseInput(text: string, prev?: XLSX.CellObject): XLSX.CellObject | null {
  if (text === '') return null
  const z = prev?.z
  const keep = z ? { z } : {}
  if (text.length > 1 && text[0] === '=') return { t: 'n', v: 0, f: text.slice(1) }
  if (/^(true|false)$/i.test(text.trim())) return { t: 'b', v: text.trim().toLowerCase() === 'true', ...keep }
  const num = text.trim().replace(/,(?=\d{3}\b)/g, '')
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(num)) return { t: 'n', v: Number(num), ...keep }
  if (z && /%/.test(String(z)) && /^[-+]?\d+(\.\d+)?%$/.test(num)) return { t: 'n', v: Number(num.slice(0, -1)) / 100, ...keep }
  if (z && XLSX.SSF.is_date(String(z))) {
    const d = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim()) ?? /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim())
    if (d) {
      const [y, m, dd] = d[1]!.length === 4 ? [d[1], d[2], d[3]] : [d[3], d[1], d[2]]
      return { t: 'n', v: (Date.UTC(Number(y), Number(m) - 1, Number(dd)) - Date.UTC(1899, 11, 30)) / 86400000, ...keep }
    }
  }
  return { t: 's', v: text }
}

const hasFormulas = (wb: XLSX.WorkBook) => wb.SheetNames.some((n) => Object.keys(wb.Sheets[n] ?? {}).some((a) => a[0] !== '!' && (wb.Sheets[n]![a] as XLSX.CellObject).f))

function runRecalc(m: Model): void {
  if (!hasFormulas(m.wb)) { m.stale.clear(); return }
  const r = recalc(m.wb)
  for (const k of r.changed) m.moved.add(k)
  m.stale = r.stale
}

/** Enter a value or formula into a cell and recompute the workbook. */
export function setCell(m: Model, sheet: string, addr: string, text: string): void {
  const ws = m.wb.Sheets[sheet]
  if (!ws) return
  const prev = cellAt(ws, addr)
  const next = parseInput(text, prev)
  if (!next) delete ws[addr]
  else {
    if (!next.f) next.w = XLSX.utils.format_cell(next)
    ws[addr] = next
    const d = dim(ws), p = XLSX.utils.decode_cell(addr)
    if (!ws['!ref'] || p.r > d.e.r || p.c > d.e.c) ws['!ref'] = XLSX.utils.encode_range({ s: d.s, e: { r: Math.max(d.e.r, p.r), c: Math.max(d.e.c, p.c) } })
  }
  m.touched.set(key(sheet, addr), { sheet, addr })
  runRecalc(m)
}

/** Raw text of a cell as the formula bar shows it. */
export const rawText = (c: XLSX.CellObject | undefined): string => (!c ? '' : c.f ? `=${c.f}` : c.t === 'b' ? (c.v ? 'TRUE' : 'FALSE') : c.t === 'e' ? shown(c) : String(c.v ?? ''))

// ---- structure: rows, columns, sheets (these make the save a rewrite) ----

function remap(idx: number, at: number, by: number): number | null {
  if (idx < at) return idx
  if (by > 0) return idx + by
  return idx >= at - by ? idx + by : null
}

/** Shift cells, styles, merges, sizes of one sheet, then fix every formula in the workbook. */
function shift(m: Model, sheet: string, axis: 'row' | 'col', at: number, by: number): void {
  const ws = m.wb.Sheets[sheet]
  const sm = m.sheets.find((s) => s.name === sheet)
  if (!ws || !sm) return
  const copy: Record<string, unknown> = {}
  for (const k of Object.keys(ws)) if (k[0] !== '!') { copy[k] = (ws as never)[k]; delete (ws as never)[k] }
  const at2 = (k: string) => { const p = XLSX.utils.decode_cell(k); const n = remap(axis === 'row' ? p.r : p.c, at, by); return n === null ? null : XLSX.utils.encode_cell(axis === 'row' ? { r: n, c: p.c } : { r: p.r, c: n }) }
  for (const [k, v] of Object.entries(copy)) { const n = at2(k); if (n) (ws as never)[n] = v as never }
  const st = new Map<string, number>()
  for (const [k, v] of sm.styleOf) { const n = at2(k); if (n) st.set(n, v) }
  sm.styleOf = st
  const d = dim(ws)
  if (axis === 'row') d.e.r = Math.max(0, d.e.r + by); else d.e.c = Math.max(0, d.e.c + by)
  ws['!ref'] = XLSX.utils.encode_range(d)
  if (ws['!merges']) {
    ws['!merges'] = ws['!merges'].flatMap((r) => {
      const a = remap(axis === 'row' ? r.s.r : r.s.c, at, by)
      const b = remap(axis === 'row' ? r.e.r : r.e.c, at, by)
      const lo = axis === 'row' ? r.s.r : r.s.c, hi = axis === 'row' ? r.e.r : r.e.c
      if (by < 0 && lo >= at && hi < at - by) return []
      const na = a ?? at, nb = b ?? at - 1
      if (nb < na) return []
      return [axis === 'row' ? { s: { r: na, c: r.s.c }, e: { r: nb, c: r.e.c } } : { s: { r: r.s.r, c: na }, e: { r: r.e.r, c: nb } }]
    })
  }
  const list = (axis === 'row' ? ws['!rows'] : ws['!cols']) as unknown[] | undefined
  if (list) { if (by > 0) list.splice(at, 0, ...Array.from({ length: by }, () => undefined)); else list.splice(at, -by) }
  const s: Shift = { sheet, axis, at, by }
  for (const n of m.wb.SheetNames) {
    const w = m.wb.Sheets[n]!
    for (const k of Object.keys(w)) { const c = cellAt(w, k); if (k[0] !== '!' && c?.f) c.f = shiftFormula(c.f, n, s) }
  }
  m.touched.clear() // addresses moved: the save is a rewrite now
  m.structural = true
  runRecalc(m)
}

export const insertRows = (m: Model, sheet: string, at: number, n = 1) => shift(m, sheet, 'row', at, n)
export const deleteRows = (m: Model, sheet: string, at: number, n = 1) => shift(m, sheet, 'row', at, -n)
export const insertCols = (m: Model, sheet: string, at: number, n = 1) => shift(m, sheet, 'col', at, n)
export const deleteCols = (m: Model, sheet: string, at: number, n = 1) => shift(m, sheet, 'col', at, -n)

export function validSheetName(m: Model, name: string, self?: string): string | null {
  if (!name.trim()) return 'Enter a name'
  if (name.length > 31) return 'At most 31 characters'
  if (/[\\/?*[\]:]/.test(name)) return 'No \\ / ? * [ ] :'
  if (m.wb.SheetNames.some((n) => n !== self && n.toLowerCase() === name.toLowerCase())) return 'A sheet has that name'
  return null
}

export function addSheet(m: Model): string {
  let i = m.wb.SheetNames.length + 1
  while (m.wb.SheetNames.includes(`Sheet${i}`)) i++
  const name = `Sheet${i}`
  XLSX.utils.book_append_sheet(m.wb, XLSX.utils.aoa_to_sheet([[]]), name)
  m.sheets.push(plain(name))
  m.structural = true; m.touched.clear()
  return name
}

export function renameSheet(m: Model, from: string, to: string): void {
  const i = m.wb.SheetNames.indexOf(from)
  if (i < 0 || from === to) return
  m.wb.SheetNames[i] = to
  m.wb.Sheets[to] = m.wb.Sheets[from]!
  delete m.wb.Sheets[from]
  if (m.wb.Workbook?.Sheets?.[i]) m.wb.Workbook.Sheets[i]!.name = to
  m.sheets.find((s) => s.name === from)!.name = to
  for (const n of m.wb.SheetNames) {
    const w = m.wb.Sheets[n]!
    for (const k of Object.keys(w)) { const c = cellAt(w, k); if (k[0] !== '!' && c?.f) c.f = renameInFormula(c.f, from, to) }
  }
  for (const nm of m.wb.Workbook?.Names ?? []) nm.Ref = renameInFormula(nm.Ref, from, to)
  m.structural = true; m.touched.clear()
  runRecalc(m)
}

export function deleteSheet(m: Model, name: string): void {
  const i = m.wb.SheetNames.indexOf(name)
  if (i < 0 || m.wb.SheetNames.length < 2) return
  m.wb.SheetNames.splice(i, 1)
  delete m.wb.Sheets[name]
  m.wb.Workbook?.Sheets?.splice(i, 1)
  m.sheets = m.sheets.filter((s) => s.name !== name)
  const q = (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`${q}!\\$?[A-Z]{1,3}\\$?\\d+(:\\$?[A-Z]{1,3}\\$?\\d+)?`, 'g')
  for (const n of m.wb.SheetNames) {
    const w = m.wb.Sheets[n]!
    for (const k of Object.keys(w)) { const c = cellAt(w, k); if (k[0] !== '!' && c?.f) c.f = c.f.replace(re, '#REF!') }
  }
  m.structural = true; m.touched.clear()
  runRecalc(m)
}

// ---- saving ----

const patchValue = (c: XLSX.CellObject): PatchValue => (c.t === 'e' ? { t: 'e', v: shown(c) || '#VALUE!' } : c.t === 'b' ? { t: 'b', v: !!c.v } : c.t === 'n' ? { t: 'n', v: Number(c.v) } : { t: 's', v: String(c.v ?? '') })

export function collectPatches(m: Model): { patches: CellPatch[]; recalc: boolean } {
  const patches: CellPatch[] = []
  let recalcNeeded = false
  for (const [k, { sheet, addr }] of m.touched) {
    const c = cellAt(m.wb.Sheets[sheet], addr)
    if (!c || c.v === undefined || c.v === null) patches.push({ sheet, addr, cell: null }) // a cleared cell may have held a formula
    else patches.push({ sheet, addr, cell: patchValue(c), ...(c.f ? { f: c.f } : {}) })
    if (c?.f || !c) recalcNeeded = true
    void k
  }
  for (const k of m.moved) {
    if (m.touched.has(k)) continue
    const [sheet, addr] = k.split('\u0000') as [string, string]
    const c = cellAt(m.wb.Sheets[sheet], addr)
    if (c?.f && c.v !== undefined) { patches.push({ sheet, addr, cell: patchValue(c), cachedOnly: true }); recalcNeeded = true }
  }
  return { patches, recalc: recalcNeeded || patches.some((p) => p.f !== undefined) }
}

/** The bytes to save. Cell edits are patched into the original package (styles and everything else untouched); structural edits, or an edit that can't be patched safely, rewrite the workbook with SheetJS. */
export async function buildXlsx(m: Model, confirmRewrite?: () => Promise<boolean>): Promise<Uint8Array> {
  if (!m.structural) {
    const { patches, recalc: rc } = collectPatches(m)
    try { return await patchXlsx(m.original, patches, rc) } catch (e) {
      if (!(e instanceof PatchUnsupported)) throw e
      if (confirmRewrite && !(await confirmRewrite())) throw new Error('Not saved: this edit sits inside a shared or array formula, which can only be saved by rewriting the workbook')
    }
  }
  const out = XLSX.write(m.wb, { bookType: 'xlsx', type: 'array', cellStyles: true }) as ArrayBuffer
  return new Uint8Array(out)
}
