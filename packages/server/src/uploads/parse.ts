// Pure format parsers; run inside extract.worker.ts, never on the server's event loop.
import type { UploadKind } from '@boathouse/protocol'
import mammoth from 'mammoth'
import { definePDFJSModule, extractText, getDocumentProxy } from 'unpdf'
import * as XLSX from 'xlsx'
import { ExtractError } from './errors.js'
import path from 'node:path'
import { DOCX_HTML_MAX, MAX_EXTRACT_CHARS, partialNote, SHEET, SLIDES, ZIP_ENTRY_MAX, ZIP_TOTAL_MAX } from './limits.js'
import { checkZip } from './detect.js'
import { sanitizeHtml } from './sanitize.js'
import { readZip } from './zip.js'

/** Read only pages `from`..`to` (default 1..end), stopping once `budget` chars are in. */
export interface PdfRead { from?: number; to?: number; budget?: number }
export interface Extracted { text: string; pages?: number; pageTexts?: string[]; pageFrom?: number; sheets?: string[]; warnings: string[] }
/** `formulas` is aligned to `rows` (undefined = no formula); present only when the sheet has any. Formulas are text: external links are never resolved. */
export interface Grid { sheets: string[]; rows: string[][]; formulas?: (string | undefined)[][]; truncated?: boolean }
export interface Slide { title: string; text: string[]; notes: string }
export { ExtractError, type ErrCode } from './errors.js'

const cap = (t: string, max = MAX_EXTRACT_CHARS) => (t.length > max ? `${t.slice(0, max)}\n${partialNote(`the first ${max.toLocaleString('en-US')} characters`)}` : t)

let pdfjs: Promise<void> | undefined
// The serverless pdf.js bundle needs Node 22 iterator helpers; the legacy build runs on Node 20.
const pdfReady = () => (pdfjs ??= definePDFJSModule(() => import('pdfjs-dist/legacy/build/pdf.mjs')))

async function pdf(b: Buffer, max = MAX_EXTRACT_CHARS, want?: PdfRead): Promise<Extracted> {
  await pdfReady()
  try {
    // PDFs can come from strangers and text extraction needs no compiled PostScript functions, so pdf.js may not call new Function.
    const doc = await getDocumentProxy(new Uint8Array(b), { isEvalSupported: false } as object) // the option is real but missing from pdf.js's typings
    if (want) return await pdfPages(doc, want)
    const { totalPages, text } = await extractText(doc, { mergePages: false })
    if (text.every((t) => !t.trim())) return { text: '', pages: totalPages, warnings: ['no text layer'] }
    // Whole pages only, up to the text budget; the rest of the pages stay in the original.
    const shown: string[] = []
    let chars = 0
    for (const [i, t] of text.entries()) {
      if (chars + t.length > max && shown.length) break
      shown.push(`--- page ${i + 1} ---\n\n${t}`)
      chars += t.length
    }
    const note = shown.length < totalPages ? `\n\n${partialNote(`the first ${shown.length} of ${totalPages} pages`)}` : ''
    return { text: shown.join('\n\n') + note, pages: totalPages, warnings: [] }
  } catch (e) {
    throw (e as Error).name === 'PasswordException' ? new ExtractError('password', 'This PDF is password-protected') : new ExtractError('corrupt', "Couldn't read that PDF")
  }
}

type Doc = Awaited<ReturnType<typeof getDocumentProxy>>
const pageText = async (doc: Doc, n: number) => ((await (await doc.getPage(n)).getTextContent()).items as { str?: string; hasEOL?: boolean }[]).filter((i) => i.str != null).map((i) => i.str! + (i.hasEOL ? '\n' : '')).join('') // as unpdf's extractText
/** Pages one at a time (same text as extractText), so a page read costs that page, not the book. Blank pages alone say nothing about the file: keep looking past `to` and before `from` for any text before calling it a scan. */
async function pdfPages(doc: Doc, { from = 1, to = doc.numPages, budget = Infinity }: PdfRead): Promise<Extracted> {
  const total = doc.numPages, end = Math.min(to, total), pageTexts: string[] = []
  let chars = 0
  for (let n = from; n <= end && chars < budget; n++) {
    pageTexts.push(await pageText(doc, n))
    chars += pageTexts.at(-1)!.length
  }
  let seen = from > total || pageTexts.some((t) => t.trim()) // past the end: the caller names the page count
  for (let n = end + 1; !seen && n <= total; n++) seen = !!(await pageText(doc, n)).trim()
  for (let n = 1; !seen && n < from; n++) seen = !!(await pageText(doc, n)).trim() // text before the range counts too: the last pages of a book are often blank
  if (!seen) return { text: '', pages: total, warnings: ['no text layer'] }
  return { text: pageTexts.join('\n\n'), pages: total, pageTexts, pageFrom: from, warnings: [] }
}

/** Macros are never run, only flagged. Not a zip (legacy .xls) = nothing to flag. */
const macroWarning = (b: Buffer): string[] => {
  try { return checkZip(b).some((n) => /(^|\/)vbaProject\.bin$/.test(n)) ? ['contains macros; they were not run'] : [] } catch { return [] }
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
async function docx(b: Buffer): Promise<Extracted> {
  try {
    const { value, messages } = await mammoth.convertToHtml({ buffer: b })
    const text = value
      .replace(/<td>([\s\S]*?)<\/td>/g, (_, c: string) => `<td>${c.replace(/<\/?p>/g, ' ').trim()}</td>`)
      .replace(/<\/td><td>/g, '\t').replace(/<\/tr>/g, '\n').replace(/<\/(p|h\d|li)>/g, '\n\n').replace(/<\/table>/g, '\n')
      .replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ENT[e]!).replace(/\n{3,}/g, '\n\n').trim()
    return { text, warnings: [...macroWarning(b), ...messages.filter((m) => m.type === 'warning').map((m) => m.message).slice(0, 5)] }
  } catch {
    throw new ExtractError('corrupt', "Couldn't read that DOCX")
  }
}

/** Sanitized HTML of a docx for the viewer. Past DOCX_HTML_MAX the HTML is dropped (`truncated`) and the viewer shows the text instead. */
export async function docxHtml(b: Buffer): Promise<{ html: string; truncated: boolean; warnings: string[] }> {
  try {
    const { value, messages } = await mammoth.convertToHtml({ buffer: b })
    const html = sanitizeHtml(value)
    return { html: html.length > DOCX_HTML_MAX ? '' : html, truncated: html.length > DOCX_HTML_MAX, warnings: [...macroWarning(b), ...messages.filter((m) => m.type === 'warning').map((m) => m.message).slice(0, 5)] }
  } catch {
    throw new ExtractError('corrupt', "Couldn't read that DOCX")
  }
}

const read = (b: Buffer, csv = false) => {
  try {
    return XLSX.read(b, { type: 'buffer', ...(csv ? { codepage: 65001 } : {}), sheetRows: SHEET.rows + 1 })
  } catch {
    throw new ExtractError('corrupt', "Couldn't read that spreadsheet")
  }
}
const rowsOf = (ws: XLSX.WorkSheet): string[][] =>
  XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '', blankrows: true }).map((r) => r.slice(0, SHEET.cols).map((c) => String(c ?? '')))
/** Formula text per cell, aligned to rowsOf (same range origin, same column cap). Empty when the sheet has none. */
const formulasOf = (ws: XLSX.WorkSheet, nrows: number): (string | undefined)[][] => {
  const ref = ws['!ref']
  if (!ref) return []
  const r = XLSX.utils.decode_range(ref)
  const out: (string | undefined)[][] = []
  let any = false
  for (let y = 0; y < nrows; y++) {
    const row: (string | undefined)[] = []
    for (let x = 0; x < Math.min(r.e.c - r.s.c + 1, SHEET.cols); x++) {
      const f = (ws[XLSX.utils.encode_cell({ r: r.s.r + y, c: r.s.c + x })] as XLSX.CellObject | undefined)?.f
      if (f) any = true
      row.push(f || undefined)
    }
    out.push(row)
  }
  return any ? out : []
}
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

function xlsx(b: Buffer): Extracted {
  const wb = read(b)
  const names = wb.SheetNames.slice(0, SHEET.sheets)
  const warnings = wb.SheetNames.length > names.length ? [`only the first ${SHEET.sheets} sheets were read`] : []
  const text = names.map((n) => {
    const rows = rowsOf(wb.Sheets[n]!)
    const shown = rows.slice(0, SHEET.textRows + 1) // header + 200 rows
    const fs = formulasOf(wb.Sheets[n]!, shown.length)
    for (const [y, r] of shown.entries()) for (const [x, f] of (fs[y] ?? []).entries()) if (f && x < r.length) r[x] = `${r[x]} (=${f})`
    const w = Math.max(1, ...shown.map((r) => r.length))
    const line = (r: string[]) => `| ${Array.from({ length: w }, (_, i) => cell(r[i] ?? '')).join(' | ')} |`
    const body = shown.length ? [line(shown[0]!), `|${' --- |'.repeat(w)}`, ...shown.slice(1).map(line)] : []
    return [`## ${n}`, '', ...body, ...(rows.length > shown.length ? ['', partialNote(`the first ${SHEET.textRows} rows of this sheet`)] : [])].join('\n')
  }).join('\n\n')
  return { text: (names.length > 1 ? `Sheets: ${names.join(', ')}\n\n` : '') + text, sheets: names, warnings: [...macroWarning(b), ...warnings] }
}

export function grid(kind: UploadKind, b: Buffer, sheet?: string): Grid {
  const wb = read(b, kind === 'csv')
  const sheets = wb.SheetNames.slice(0, SHEET.sheets)
  const ws = wb.Sheets[sheet && sheets.includes(sheet) ? sheet : sheets[0]!]
  if (!ws) return { sheets, rows: [] }
  let all = rowsOf(ws)
  if (all.length === 1 && all[0]!.every((c) => !c)) all = [] // an empty file parses to one blank cell
  const rows = all.slice(0, SHEET.rows)
  const fs = kind === 'csv' || !rows.length ? [] : formulasOf(ws, rows.length) // csv: SheetJS reads "=1+1" as a formula; here it is literal text
  return { sheets, rows, ...(fs.length ? { formulas: fs } : {}), ...(all.length > SHEET.rows ? { truncated: true } : {}) }
}

const unxml = (t: string) => t.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
  if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase() as 'amp']
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
})
const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1]
/** Internal relationship targets by id, as zip paths. TargetMode="External" is dropped: nothing is ever fetched. */
function rels(xml: string | undefined, from: string): Map<string, { type: string; target: string }> {
  const m = new Map<string, { type: string; target: string }>()
  for (const [tag] of (xml ?? '').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(tag, 'Id'), t = attr(tag, 'Target')
    if (!id || !t || attr(tag, 'TargetMode') === 'External') continue
    const target = path.posix.normalize(t.startsWith('/') ? t.slice(1) : path.posix.join(path.posix.dirname(from), t))
    if (!target.startsWith('..')) m.set(id, { type: attr(tag, 'Type') ?? '', target })
  }
  return m
}
const runs = (x: string) => unxml([...x.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\s*\/>/g)].map((r) => r[1] ?? ' ').join(''))
const paras = (x: string) => [...x.matchAll(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g)].map((p) => runs(p[0]).trim()).filter(Boolean)
const SKIP_PH = /<p:ph\b[^>]*\btype="(sldNum|dt|ftr|hdr)"/
/** Title, body lines (tables as tab-separated rows) in document order, from one slide or notes part. */
function shapes(xml: string): { title: string; lines: string[] } {
  const titles: string[] = [], lines: string[] = []
  for (const [sh] of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>|<p:graphicFrame\b[\s\S]*?<\/p:graphicFrame>/g)) {
    if (SKIP_PH.test(sh)) continue
    if (sh.startsWith('<p:graphicFrame')) {
      for (const [tr] of sh.matchAll(/<a:tr\b[\s\S]*?<\/a:tr>/g)) lines.push([...tr.matchAll(/<a:tc\b[\s\S]*?<\/a:tc>/g)].map((c) => paras(c[0]).join(' ')).join('\t'))
    } else if (/<p:ph\b[^>]*\btype="(title|ctrTitle)"/.test(sh)) titles.push(...paras(sh))
    else lines.push(...paras(sh))
  }
  return { title: titles.join(' '), lines }
}

/** Structured pptx read: slides in presentation order (not file order), capped at SLIDES.slides; `total` is the real count. Macros are flagged, never run. */
export function slidesOf(b: Buffer): { slides: Slide[]; total: number; warnings: string[] } {
  const z = readZip(b, { maxEntryBytes: ZIP_ENTRY_MAX, maxTotalBytes: ZIP_TOTAL_MAX })
  const txt = (n: string) => z.read(n)?.toString('utf8')
  const pres = txt('ppt/presentation.xml')
  if (!pres || !/<p:presentation\b/.test(pres)) throw new ExtractError('corrupt', "Couldn't read that PPTX")
  const rel = rels(txt('ppt/_rels/presentation.xml.rels'), 'ppt/presentation.xml')
  const order = [...pres.matchAll(/<p:sldId\b[^>]*>/g)].map((m) => rel.get(attr(m[0], 'r:id') ?? '')?.target).filter((t): t is string => !!t)
  const warnings = z.names.some((n) => /(^|\/)vbaProject\.bin$/.test(n)) ? ['contains macros; they were not run'] : []
  const slides: Slide[] = []
  for (const name of order.slice(0, SLIDES.slides)) {
    const xml = txt(name)
    if (xml === undefined) { warnings.push(`${name} is missing`); continue }
    const { title, lines } = shapes(xml)
    const notePart = [...rels(txt(path.posix.join(path.posix.dirname(name), '_rels', `${path.posix.basename(name)}.rels`)), name).values()].find((r) => r.type.endsWith('/notesSlide'))
    const nx = notePart && txt(notePart.target)
    slides.push({ title, text: lines, notes: nx ? shapes(nx).lines.join('\n') : '' })
  }
  if (order.length > slides.length && order.length > SLIDES.slides) warnings.push(partialNote(`the first ${SLIDES.slides} of ${order.length} slides`))
  return { slides, total: order.length, warnings }
}

function pptx(b: Buffer): Extracted {
  try {
    const { slides, total, warnings } = slidesOf(b)
    const text = slides.map((s, i) => [`--- slide ${i + 1}${s.title ? `: ${s.title}` : ''} ---`, ...(s.text.length ? ['', ...s.text] : []), ...(s.notes ? ['', `Notes: ${s.notes}`] : [])].join('\n')).join('\n\n')
    return { text, pages: total, warnings }
  } catch (e) {
    throw e instanceof ExtractError ? e : new ExtractError('corrupt', "Couldn't read that PPTX")
  }
}

/** No I/O beyond the buffer in. Images have no text; csv/text are decoded as is. */
export async function extractNow(kind: UploadKind, b: Buffer, max = MAX_EXTRACT_CHARS, want?: PdfRead): Promise<Extracted> {
  const r = kind === 'pdf' ? await pdf(b, max, want) : kind === 'docx' ? await docx(b) : kind === 'xlsx' ? xlsx(b) : kind === 'pptx' ? pptx(b) : { text: kind === 'image' ? '' : b.toString('utf8'), warnings: [] }
  return kind === 'pdf' ? r : { ...r, text: cap(r.text, max) } // pdf is already cut at a page boundary, with its note
}
