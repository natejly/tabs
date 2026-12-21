import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import { checkZip, cleanName, detectKind } from './detect.js'
import { putBlob, readBlob, sweepBlobs } from './blobs.js'
import { extract, grid, runWorker } from './extract.js'
import { csv, docx, hello, pdf, png, xlsx, zip } from './fixtures/make-fixtures.js'

const msg = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'edge-'))

test('detect: a text file that talks about PDFs is still text', () => {
  assert.equal(detectKind('howto.md', Buffer.from('# Notes\nFiles start with %PDF- and then a version number.\n')).kind, 'text')
  assert.equal(detectKind('howto.txt', Buffer.from('%PDF- is the magic number of a pdf file')).kind, 'text')
  assert.equal(detectKind('a.csv', Buffer.from('x,y\n%PDF-,1\n')).kind, 'csv')
})

test('detect: empty and tiny files', () => {
  assert.equal(detectKind('empty.md', Buffer.alloc(0)).kind, 'text')
  assert.equal(detectKind('empty.csv', Buffer.alloc(0)).kind, 'csv')
  for (const n of ['e.pdf', 'e.png', 'e.docx', 'e.xlsx', 'e.xls']) assert.match(msg(() => detectKind(n, Buffer.alloc(0))), /isn't a real/, n)
  assert.match(msg(() => detectKind('t.png', Buffer.from('GIF8'))), /isn't a real png/)
  assert.match(msg(() => detectKind('t.pdf', Buffer.from('%PDF-1'))), /isn't a real pdf/)
})

test('detect: cross-format fakes are refused', () => {
  const book = xlsx(3), memo = docx()
  assert.match(msg(() => detectKind('b.docx', book)), /isn't a real docx/)
  assert.match(msg(() => detectKind('m.xlsx', memo)), /isn't a real xlsx/)
  assert.match(msg(() => detectKind('m.xls', memo)), /isn't a real xls/)
  assert.match(msg(() => detectKind('p.png', hello())), /isn't a real png/)
  assert.match(msg(() => detectKind('h.pdf', png())), /isn't a real pdf/)
  assert.match(msg(() => detectKind('n.md', png())), /isn't a real md/)
  assert.match(msg(() => detectKind('n.json', Buffer.from('{"a":\0}'))), /isn't a real json/)
  assert.match(msg(() => detectKind('n.csv', Buffer.from('a,b\0\n'))), /isn't a real csv/)
  assert.match(msg(() => detectKind('z.docx', zip({ 'readme.txt': 'hi' }))), /isn't a real docx/)
  // html, source code and archives are supported now (highlighted, rendered or browsed in the viewer); svg and programs are not
  for (const n of ['x.svg', 'x.exe', 'noext', 'x.pdf.exe']) assert.match(msg(() => detectKind(n, Buffer.from('<svg/>'))), /isn't supported/, n)
})

test('detect: image media type follows the bytes, not the extension', () => {
  assert.equal(detectKind('really-a-png.jpg', png()).mediaType, 'image/png')
})

test('checkZip: truncated, garbage and out-of-range directories are errors, not crashes', () => {
  const z = zip({ 'a.txt': 'hello' })
  assert.match(msg(() => checkZip(Buffer.alloc(0))), /valid zip/)
  assert.match(msg(() => checkZip(z.subarray(0, z.length - 5))), /valid zip/)
  const bad = Buffer.from(z)
  bad.writeUInt32LE(0xffffff, bad.length - 6) // central directory offset past the end
  assert.match(msg(() => checkZip(bad)), /valid zip/)
  const lie = Buffer.from(z)
  lie.writeUInt16LE(60000, lie.length - 12) // claims more entries than exist
  assert.match(msg(() => checkZip(lie)), /too many files|valid zip/)
  assert.deepEqual(checkZip(z), ['a.txt'])
  assert.match(msg(() => checkZip(zip({ a: 'x' }), 10, 2000, 10).length ? '' : 'ok'), /^$/) // declared == real size 1 byte, under 10
  assert.match(msg(() => checkZip(zip({ a: 'x' }, 100_000), 10, 2000, 10)), /zip bomb/)
})

test('cleanName: paths, dots, control chars, empties, length', () => {
  assert.equal(cleanName('../../etc/passwd.md'), 'passwd.md')
  assert.equal(cleanName('C:\\Users\\me\\a.pdf'), 'a.pdf')
  assert.equal(cleanName('a\r\nb.md'), 'ab.md')
  assert.equal(cleanName(''), 'file')
  assert.equal(cleanName('/'), 'file')
  assert.equal(cleanName('..'), 'file')
  assert.equal(cleanName('a..b.pdf'), 'ab.pdf')
  assert.equal(cleanName('  spaced.md  '), 'spaced.md')
  const long = cleanName(`${'é'.repeat(300)}.docx`)
  assert.equal(long.length, 200)
  assert.ok(long.endsWith('.docx'))
})

test('extract: corrupt inputs give typed errors, never hang or crash', async () => {
  const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: Error & { code?: string }) => e.code)
  assert.equal(await code(extract('pdf', Buffer.from('%PDF-1.4\ngarbage'))), 'corrupt')
  assert.equal(await code(extract('pdf', hello().subarray(0, 200))), 'corrupt')
  assert.equal(await code(extract('docx', zip({ 'word/document.xml': '<<<not xml' }))), 'corrupt')
  assert.equal(await code(extract('docx', Buffer.from('PK\x03\x04junk'))), 'corrupt')
  assert.equal(await code(extract('xlsx', zip({ 'xl/workbook.xml': 'nope' }))), 'corrupt')
})

test('extract xlsx: pipes escaped, 100 column cap, 20 sheet cap with a warning, empty sheet', async () => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a|b', 'line\nbreak'], [1, 2]]), 'Pipes')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([Array.from({ length: 130 }, (_, i) => `c${i}`)]), 'Wide')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), 'Empty')
  for (let i = 0; i < 22; i++) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[i]]), `S${i}`)
  const r = await extract('xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer)
  assert.equal(r.sheets!.length, 20)
  assert.ok(r.warnings.some((w) => /first 20 sheets/.test(w)))
  assert.match(r.text, /\| a\\\|b \| line break \|/)
  assert.ok(r.text.includes('c99') && !r.text.includes('c100'))
  assert.match(r.text, /## Empty\n*(?=\n## )/)
  assert.ok(!r.text.includes('## S18'))
})

test('grid: unknown sheet falls back to the first, wide rows are capped, quoted multiline csv', async () => {
  const g = await grid('xlsx', xlsx(3), 'Nope')
  assert.deepEqual(g.rows[0], ['id', 'name'])
  assert.deepEqual(g.sheets, ['Data', 'Calc'])
  const c = await grid('csv', Buffer.from('a,b\n"x, y","multi\nline"\n'))
  assert.deepEqual(c.rows, [['a', 'b'], ['x, y', 'multi\nline']])
  assert.deepEqual((await grid('csv', Buffer.alloc(0))).rows, [])
  const wide = await grid('csv', Buffer.from(Array.from({ length: 150 }, (_, i) => i).join(',')))
  assert.equal(wide.rows[0]!.length, 100)
  const utf = await grid('csv', Buffer.from('naïve,日本\n1,2\n'))
  assert.deepEqual(utf.rows[0], ['naïve', '日本'])
})

test('extract csv keeps plain text; images have none; text decodes utf8', async () => {
  assert.equal((await extract('csv', csv())).text, 'a,b\n1,2\n3,4\n')
  assert.equal((await extract('image', png())).text, '')
  assert.equal((await extract('text', Buffer.from('héllo ✓'))).text, 'héllo ✓')
})

test('worker: a throwing script and a silent exit are typed errors; timeout kills the thread', async () => {
  const d = tmp()
  const boom = path.join(d, 'boom.mjs'), quiet = path.join(d, 'quiet.mjs')
  fs.writeFileSync(boom, 'throw new Error("x")')
  fs.writeFileSync(quiet, '')
  await assert.rejects(runWorker(boom, {}, 5000), (e: Error & { code?: string }) => e.code === 'corrupt')
  await assert.rejects(runWorker(quiet, {}, 5000), (e: Error & { code?: string }) => e.code === 'corrupt' && /without a result|read that file/.test(e.message))
  const spin = path.join(d, 'spin.mjs')
  fs.writeFileSync(spin, 'for (;;) {}')
  const t0 = Date.now()
  await assert.rejects(runWorker(spin, {}, 150), (e: Error & { code?: string }) => e.code === 'timeout')
  assert.ok(Date.now() - t0 < 3000)
})

test('worker: parallel extractions do not interfere', async () => {
  const rs = await Promise.all([extract('pdf', pdf(['alpha'])), extract('pdf', pdf(['beta'])), extract('docx', docx()), extract('xlsx', xlsx(2))])
  assert.match(rs[0].text, /alpha/)
  assert.match(rs[1].text, /beta/)
  assert.match(rs[2].text, /Quarterly memo/)
  assert.deepEqual(rs[3].sheets, ['Data', 'Calc'])
})

test('blobs: no temp files left, missing dir is fine, strays that are not blobs survive a sweep', () => {
  const root = tmp()
  assert.equal(sweepBlobs(root, new Set()), 0)
  const id = putBlob(root, Buffer.from('x'))
  assert.deepEqual(fs.readdirSync(path.join(root, 'blobs')), [id])
  fs.writeFileSync(path.join(root, 'blobs', 'README'), 'mine')
  assert.equal(sweepBlobs(root, new Set()), 1)
  assert.deepEqual(fs.readdirSync(path.join(root, 'blobs')), ['README'])
  assert.equal(readBlob(root, id), undefined)
  assert.equal(readBlob(root, 'A'.repeat(64)), undefined)
  assert.equal(readBlob(root, `${id}/../${id}`), undefined)
  assert.equal(fs.statSync(path.join(root, 'blobs')).mode & 0o077, 0)
})

// Source-level on purpose: no cheap fixture makes pdf.js reach a PostScript function, so this pins the option instead.
test('pdf.js is opened with eval disabled', () => {
  assert.match(fs.readFileSync(new URL('./parse.ts', import.meta.url), 'utf8'), /getDocumentProxy\(new Uint8Array\(b\), \{ isEvalSupported: false \} as object\)/)
})
