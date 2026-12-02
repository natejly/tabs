import JSZip from 'jszip'
import { parseXml as parse, serializeXml as ser } from './xml'
import * as XLSX from 'xlsx'

/** The edit can't be made safely in place (a shared or array formula would be orphaned): the caller falls back to a rewrite. */
export class PatchUnsupported extends Error {}

export type PatchValue = { t: 'n' | 's' | 'b' | 'e'; v: number | string | boolean }
export interface CellPatch {
  sheet: string
  addr: string
  /** null clears the cell's content (its style stays). */
  cell: PatchValue | null
  /** A formula to store (without "="); the value is its cached result. */
  f?: string
  /** Only refresh the cached value of a formula cell that already has one (a dependent of an edit): its `<f>` is left untouched. */
  cachedOnly?: boolean
}

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const XML_NS = 'http://www.w3.org/XML/1998/namespace'
const kids = (e: Element, name?: string): Element[] => {
  const out: Element[] = []
  for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 1 && (!name || (n as Element).localName === name)) out.push(n as Element)
  return out
}

/** Sheet name -> part path inside the zip, from workbook.xml and its relationships. */
export async function sheetPaths(zip: JSZip): Promise<Map<string, string>> {
  const wbXml = await zip.file('xl/workbook.xml')?.async('string')
  const relXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string')
  const out = new Map<string, string>()
  if (!wbXml || !relXml) return out
  const rels = new Map<string, string>()
  for (const r of Array.from(parse(relXml).getElementsByTagName('Relationship'))) {
    const t = r.getAttribute('Target') ?? ''
    rels.set(r.getAttribute('Id') ?? '', t.startsWith('/') ? t.slice(1) : `xl/${t}`.replace(/xl\/\.\.\//, ''))
  }
  for (const s of Array.from(parse(wbXml).getElementsByTagName('sheet'))) {
    const id = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? s.getAttribute('r:id') ?? ''
    const p = rels.get(id)
    if (p) out.set(s.getAttribute('name') ?? '', p)
  }
  return out
}

const rowNum = (e: Element) => Number(e.getAttribute('r') ?? 0)
const colOf = (addr: string) => XLSX.utils.decode_cell(addr).c

function setCell(doc: Document, c: Element, p: CellPatch): void {
  const f = kids(c, 'f')[0]
  const shared = f && (f.getAttribute('t') === 'shared' || f.getAttribute('t') === 'array')
  if (shared && !p.cachedOnly && (f.getAttribute('ref') || f.getAttribute('t') === 'array')) throw new PatchUnsupported('part of a shared or array formula')
  const keepF = p.cachedOnly && f
  for (const k of kids(c)) if (!(keepF && k === f)) c.removeChild(k)
  c.removeAttribute('t')
  const make = (name: string, text?: string) => { const e = doc.createElementNS(c.namespaceURI ?? NS_MAIN, name); if (text !== undefined) e.appendChild(doc.createTextNode(text)); return e }
  if (p.f !== undefined && !p.cachedOnly) c.appendChild(make('f', p.f))
  const v = p.cell
  if (!v) return
  if (v.t === 'n') c.appendChild(make('v', String(v.v)))
  else if (v.t === 'b') { c.setAttribute('t', 'b'); c.appendChild(make('v', v.v ? '1' : '0')) }
  else if (v.t === 'e') { c.setAttribute('t', 'e'); c.appendChild(make('v', String(v.v))) }
  else if (p.f !== undefined || keepF) { c.setAttribute('t', 'str'); c.appendChild(make('v', String(v.v))) } // a formula's text result
  else {
    c.setAttribute('t', 'inlineStr')
    const is = make('is'), t = make('t', String(v.v))
    if (/^\s|\s$|\n/.test(String(v.v))) t.setAttributeNS(XML_NS, 'xml:space', 'preserve')
    is.appendChild(t); c.appendChild(is)
  }
}

function patchSheet(xml: string, patches: CellPatch[]): string {
  const doc = parse(xml)
  const data = doc.getElementsByTagName('sheetData')[0]
  if (!data) throw new PatchUnsupported('no sheetData')
  const rows = new Map<number, Element>()
  for (const r of kids(data, 'row')) rows.set(rowNum(r), r)
  let ref: XLSX.Range | undefined
  const dim = doc.getElementsByTagName('dimension')[0]
  if (dim?.getAttribute('ref')) { try { ref = XLSX.utils.decode_range(dim.getAttribute('ref')!) } catch { /* leave it */ } }
  for (const p of patches) {
    const { r, c } = XLSX.utils.decode_cell(p.addr)
    let row = rows.get(r + 1)
    if (!row) {
      row = doc.createElementNS(data.namespaceURI ?? NS_MAIN, 'row')
      row.setAttribute('r', String(r + 1))
      const after = [...rows.keys()].filter((k) => k > r + 1).sort((a, b) => a - b)[0]
      if (after !== undefined) data.insertBefore(row, rows.get(after)!); else data.appendChild(row)
      rows.set(r + 1, row)
    }
    row.removeAttribute('spans')
    let cell = kids(row, 'c').find((e) => e.getAttribute('r') === p.addr)
    if (!cell) {
      if (!p.cell) continue // clearing a cell that doesn't exist
      cell = doc.createElementNS(data.namespaceURI ?? NS_MAIN, 'c')
      cell.setAttribute('r', p.addr)
      const next = kids(row, 'c').find((e) => colOf(e.getAttribute('r') ?? 'A1') > c)
      if (next) row.insertBefore(cell, next); else row.appendChild(cell)
    }
    setCell(doc, cell, p)
    if (ref && p.cell) ref = { s: { r: Math.min(ref.s.r, r), c: Math.min(ref.s.c, c) }, e: { r: Math.max(ref.e.r, r), c: Math.max(ref.e.c, c) } }
  }
  if (dim && ref) dim.setAttribute('ref', XLSX.utils.encode_range(ref))
  return ser(doc)
}

/** Without a calc chain Excel rebuilds it, and fullCalcOnLoad makes it recompute every formula on open: our cached values are a courtesy, never the last word. */
async function forceRecalc(zip: JSZip): Promise<void> {
  zip.remove('xl/calcChain.xml')
  const ct = await zip.file('[Content_Types].xml')?.async('string')
  if (ct) {
    const d = parse(ct)
    for (const o of Array.from(d.getElementsByTagName('Override'))) if (o.getAttribute('PartName') === '/xl/calcChain.xml') o.parentNode?.removeChild(o)
    zip.file('[Content_Types].xml', ser(d))
  }
  const rel = await zip.file('xl/_rels/workbook.xml.rels')?.async('string')
  if (rel) {
    const d = parse(rel)
    for (const o of Array.from(d.getElementsByTagName('Relationship'))) if (/\/calcChain$/.test(o.getAttribute('Type') ?? '')) o.parentNode?.removeChild(o)
    zip.file('xl/_rels/workbook.xml.rels', ser(d))
  }
  const wbx = await zip.file('xl/workbook.xml')?.async('string')
  if (wbx) {
    const d = parse(wbx)
    let calc = d.getElementsByTagName('calcPr')[0]
    if (!calc) {
      calc = d.createElementNS(d.documentElement.namespaceURI ?? NS_MAIN, 'calcPr')
      const later = new Set(['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'])
      const before = kids(d.documentElement).find((e) => later.has(e.localName))
      if (before) d.documentElement.insertBefore(calc, before); else d.documentElement.appendChild(calc)
    }
    calc.setAttribute('fullCalcOnLoad', '1')
    zip.file('xl/workbook.xml', ser(d))
  }
}

/** Edits cells inside the original package. Only the touched sheet parts change (plus the calc chain when formulas are involved); every other part keeps its bytes. */
export async function patchXlsx(original: Uint8Array, patches: CellPatch[], recalc = patches.some((p) => p.f !== undefined || p.cachedOnly)): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(original)
  const paths = await sheetPaths(zip)
  const by = new Map<string, CellPatch[]>()
  for (const p of patches) {
    const part = paths.get(p.sheet)
    if (!part || !zip.file(part)) throw new PatchUnsupported(`no part for sheet ${p.sheet}`)
    by.set(part, [...(by.get(part) ?? []), p])
  }
  for (const [part, ps] of by) zip.file(part, patchSheet((await zip.file(part)!.async('string')), ps))
  if (recalc) await forceRecalc(zip)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
