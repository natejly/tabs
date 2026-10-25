// Pure format parsers; run inside extract.worker.ts, never on the server's event loop.
import type { UploadKind } from '@boathouse/protocol'
import mammoth from 'mammoth'
import { definePDFJSModule, extractText, getDocumentProxy } from 'unpdf'
import * as XLSX from 'xlsx'
import { MAX_EXTRACT_CHARS, partialNote, SHEET } from './limits.js'

export interface Extracted { text: string; pages?: number; sheets?: string[]; warnings: string[] }
export interface Grid { sheets: string[]; rows: string[][]; truncated?: boolean }
/** `limit`: the worker ran out of its heap cap; the file is fine, it is just too big to read here. */
export type ErrCode = 'password' | 'timeout' | 'corrupt' | 'limit'
export class ExtractError extends Error {
  constructor(public code: ErrCode, message: string) { super(message) }
}

const cap = (t: string, max = MAX_EXTRACT_CHARS) => (t.length > max ? `${t.slice(0, max)}\n${partialNote(`the first ${max.toLocaleString('en-US')} characters`)}` : t)

let pdfjs: Promise<void> | undefined
// The serverless pdf.js bundle needs Node 22 iterator helpers; the legacy build runs on Node 20.
const pdfReady = () => (pdfjs ??= definePDFJSModule(() => import('pdfjs-dist/legacy/build/pdf.mjs')))

async function pdf(b: Buffer, max = MAX_EXTRACT_CHARS): Promise<Extracted> {
  await pdfReady()
  try {
    const doc = await getDocumentProxy(new Uint8Array(b))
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

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
async function docx(b: Buffer): Promise<Extracted> {
  try {
    const { value, messages } = await mammoth.convertToHtml({ buffer: b })
    const text = value
      .replace(/<td>([\s\S]*?)<\/td>/g, (_, c: string) => `<td>${c.replace(/<\/?p>/g, ' ').trim()}</td>`)
      .replace(/<\/td><td>/g, '\t').replace(/<\/tr>/g, '\n').replace(/<\/(p|h\d|li)>/g, '\n\n').replace(/<\/table>/g, '\n')
      .replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ENT[e]!).replace(/\n{3,}/g, '\n\n').trim()
    return { text, warnings: messages.filter((m) => m.type === 'warning').map((m) => m.message).slice(0, 5) }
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
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

function xlsx(b: Buffer): Extracted {
  const wb = read(b)
  const names = wb.SheetNames.slice(0, SHEET.sheets)
  const warnings = wb.SheetNames.length > names.length ? [`only the first ${SHEET.sheets} sheets were read`] : []
  const text = names.map((n) => {
    const rows = rowsOf(wb.Sheets[n]!)
    const shown = rows.slice(0, SHEET.textRows + 1) // header + 200 rows
    const w = Math.max(1, ...shown.map((r) => r.length))
    const line = (r: string[]) => `| ${Array.from({ length: w }, (_, i) => cell(r[i] ?? '')).join(' | ')} |`
    const body = shown.length ? [line(shown[0]!), `|${' --- |'.repeat(w)}`, ...shown.slice(1).map(line)] : []
    return [`## ${n}`, '', ...body, ...(rows.length > shown.length ? ['', partialNote(`the first ${SHEET.textRows} rows of this sheet`)] : [])].join('\n')
  }).join('\n\n')
  return { text, sheets: names, warnings }
}

export function grid(kind: UploadKind, b: Buffer, sheet?: string): Grid {
  const wb = read(b, kind === 'csv')
  const sheets = wb.SheetNames.slice(0, SHEET.sheets)
  const ws = wb.Sheets[sheet && sheets.includes(sheet) ? sheet : sheets[0]!]
  if (!ws) return { sheets, rows: [] }
  let all = rowsOf(ws)
  if (all.length === 1 && all[0]!.every((c) => !c)) all = [] // an empty file parses to one blank cell
  return { sheets, rows: all.slice(0, SHEET.rows), ...(all.length > SHEET.rows ? { truncated: true } : {}) }
}

/** No I/O beyond the buffer in. Images have no text; csv/text are decoded as is. */
export async function extractNow(kind: UploadKind, b: Buffer, max = MAX_EXTRACT_CHARS): Promise<Extracted> {
  const r = kind === 'pdf' ? await pdf(b, max) : kind === 'docx' ? await docx(b) : kind === 'xlsx' ? xlsx(b) : { text: kind === 'image' ? '' : b.toString('utf8'), warnings: [] }
  return kind === 'pdf' ? r : { ...r, text: cap(r.text, max) } // pdf is already cut at a page boundary, with its note
}
