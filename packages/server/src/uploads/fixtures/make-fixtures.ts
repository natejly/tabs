// Builders for the tiny test fixtures; `tsx make-fixtures.ts` writes them next to this file.
import fs from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import * as XLSX from 'xlsx'

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

/** Minimal zip writer (deflate). `declare` overrides the uncompressed size written to the central directory. */
export function zip(entries: Record<string, string | Buffer>, declare?: number): Buffer {
  const out: Buffer[] = [], cd: Buffer[] = []
  let off = 0
  for (const [name, v] of Object.entries(entries)) {
    const raw = Buffer.from(v), data = deflateRawSync(raw), nm = Buffer.from(name), crc = crc32(raw)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10)
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(declare ?? raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42)
    out.push(lh, nm, data); cd.push(ch, nm)
    off += 30 + nm.length + data.length
  }
  const cdb = Buffer.concat(cd), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(cd.length / 2, 8); end.writeUInt16LE(cd.length / 2, 10); end.writeUInt32LE(cdb.length, 12); end.writeUInt32LE(off, 16)
  return Buffer.concat([...out, cdb, end])
}

/** One page per string; null = no text layer. `encrypt` adds a Standard handler pdf.js cannot open without a password. */
export function pdf(pages: (string | null)[], encrypt = false): Buffer {
  const objs: string[] = []
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')
  objs.push('<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((t, i) => {
    const body = t === null ? '0 0 m 10 10 l S' : `BT /F1 12 Tf 72 700 Td (${t.replace(/[()\\]/g, '\\$&')}) Tj ET`
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`)
  })
  if (encrypt) objs.push(`<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -4 >>`)
  let s = '%PDF-1.4\n'
  const offs: number[] = []
  objs.forEach((o, i) => { offs.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const x = s.length
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R${encrypt ? ` /Encrypt ${objs.length} 0 R /ID [<${'11'.repeat(16)}><${'11'.repeat(16)}>]` : ''} >>\nstartxref\n${x}\n%%EOF\n`
  return Buffer.from(s, 'latin1')
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const p = (t: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${t}</w:t></w:r></w:p>`
const tc = (t: string) => `<w:tc>${p(t)}</w:tc>`
export const docx = (): Buffer => zip({
  '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body>${p('Quarterly memo', 'Heading1')}${p('Revenue grew steadily.')}<w:tbl><w:tr>${tc('Region')}${tc('Sales')}</w:tr><w:tr>${tc('North')}${tc('42')}</w:tr></w:tbl></w:body></w:document>`,
})

/** book.xlsx: sheet "Data" has 300 rows; sheet "Calc" has a formula (cached value 3). */
export function xlsx(rows = 300): Buffer {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['id', 'name'], ...Array.from({ length: rows }, (_, i) => [i + 1, `row${i + 1}`])]), 'Data')
  const calc = XLSX.utils.aoa_to_sheet([[1], [2]])
  calc.A3 = { t: 'n', v: 3, f: 'A1+A2' }
  calc['!ref'] = 'A1:A3'
  XLSX.utils.book_append_sheet(wb, calc, 'Calc')
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

export const csv = (): Buffer => Buffer.from('a,b\n1,2\n3,4\n')
/** 1x1 PNG. */
export const png = (): Buffer => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
export const hello = (): Buffer => pdf(['Hello page one', 'Second page text'])

if (process.argv[1]?.endsWith('make-fixtures.ts')) {
  const d = new URL('.', import.meta.url).pathname
  const out: Record<string, Buffer> = {
    'hello.pdf': hello(), 'scanned.pdf': pdf([null]), 'encrypted.pdf': pdf(['secret'], true), 'memo.docx': docx(), 'book.xlsx': xlsx(),
    'plain.csv': csv(), 'fake.pdf': png(), 'pixel.png': png(), 'bomb.docx': zip({ 'word/document.xml': '<w:document/>' }, 150 * 1024 * 1024),
  }
  for (const [n, b] of Object.entries(out)) fs.writeFileSync(d + n, b)
}
