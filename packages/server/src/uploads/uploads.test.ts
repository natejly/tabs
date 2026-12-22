import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { UploadKind } from '@boathouse/protocol'
import { cleanName, checkZip, detectKind, textKindOf } from './detect.js'
import { extract, grid, runWorker } from './extract.js'
import { MB, SUPPORTED_TYPES } from './limits.js'
import { putBlob, readBlob, sweepBlobs } from './blobs.js'
import { csv, docx, hello, pdf, png, xlsx, zip } from './fixtures/make-fixtures.js'

test('detect: magic bytes beat the extension', () => {
  assert.deepEqual(detectKind('a.pdf', hello()), { kind: 'pdf', fileKind: 'pdf', mediaType: 'application/pdf', ext: 'pdf' })
  assert.equal(detectKind('a.docx', docx()).kind, 'docx')
  assert.equal(detectKind('a.xlsx', xlsx(3)).fileKind, 'xlsx')
  assert.equal(detectKind('a.PNG', png()).mediaType, 'image/png')
  assert.equal(detectKind('a.png', Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(12).fill(0)])).mediaType, 'image/jpeg')
  assert.deepEqual(detectKind('x.csv', csv()), { kind: 'csv', fileKind: 'csv', mediaType: 'text/csv', ext: 'csv' })
  assert.equal(detectKind('n.md', Buffer.from('# hi')).kind, 'text')
  assert.equal(detectKind('n.json', Buffer.from('{}')).fileKind, 'json')
})

test('detect: fake files and unsupported types get clear messages', () => {
  assert.throws(() => detectKind('fake.pdf', png()), /That file isn't a real pdf/)
  assert.throws(() => detectKind('fake.docx', xlsx(2)), /isn't a real docx/)
  assert.throws(() => detectKind('fake.xlsx', docx()), /isn't a real xlsx/)
  assert.throws(() => detectKind('a.txt', png()), /isn't a real txt/)
  assert.throws(() => detectKind('a.txt', Buffer.from('a\0b')), /isn't a real txt/)
  for (const n of ['a.pptm', 'a.exe', 'a.doc', 'noext']) assert.throws(() => detectKind(n, Buffer.from('x')), (e: Error) => e.message.includes(SUPPORTED_TYPES))
})

test('zip bombs: entry count and unpacked/packed ratio (never absolute size)', () => {
  checkZip(docx())
  assert.throws(() => checkZip(zip({ 'a.xml': 'x' }, 101 * MB)), /zip bomb/)
  const many = Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`f${i}`, 'x']))
  assert.throws(() => checkZip(zip(many), undefined, 2000), /too many files/)
  assert.equal(checkZip(zip(many)).length, 2001) // an Office file with over 2000 parts is no longer refused
  assert.throws(() => detectKind('b.docx', zip({ 'word/document.xml': 'x' }, 200 * MB)), /zip bomb/)
  checkZip(zip({ 'a.xml': 'x' }, 30 * MB)) // a big expansion under the floor is harmless
})

test('names are sanitized', () => {
  assert.equal(cleanName('../../etc/pa\u0000ss/wd.txt'), 'wd.txt')
  assert.equal(cleanName('a..b\x07c.md'), 'abc.md')
  const long = cleanName('x'.repeat(300) + '.pdf')
  assert.equal(long.length, 200)
  assert.ok(long.endsWith('.pdf'))
  assert.equal(textKindOf('a.MD'), 'md')
  assert.equal(textKindOf('a.pdf'), undefined)
})

test('extract pdf: both pages, page count; scanned is empty with a warning; encrypted is a typed error', async () => {
  const r = await extract('pdf', hello())
  assert.equal(r.pages, 2)
  assert.match(r.text, /--- page 1 ---\n\nHello page one/)
  assert.match(r.text, /--- page 2 ---\n\nSecond page text/)
  const s = await extract('pdf', pdf([null]))
  assert.equal(s.text.trim(), '')
  assert.equal(s.pages, 1)
  assert.ok(s.warnings.some((w) => /no text layer/.test(w)))
  await assert.rejects(extract('pdf', pdf(['x'], true)), (e: Error & { code?: string }) => e.code === 'password' && /password-protected/.test(e.message))
})

test('extract docx: heading, paragraph, tab-separated table', async () => {
  const r = await extract('docx', docx())
  assert.match(r.text, /Quarterly memo/)
  assert.match(r.text, /Revenue grew steadily\./)
  assert.match(r.text, /Region\tSales\nNorth\t42/)
})

test('extract xlsx: sheets, 200-row markdown table, more-rows line, cached formula value', async () => {
  const r = await extract('xlsx', xlsx(300))
  assert.deepEqual(r.sheets, ['Data', 'Calc'])
  assert.match(r.text, /## Data\n\n\| id \| name \|/)
  assert.match(r.text, /\| 200 \| row200 \|/)
  assert.doesNotMatch(r.text, /row201/)
  assert.match(r.text, /\[Showing the first 200 rows of this sheet; the full file is attached\]/)
  assert.match(r.text, /## Calc[\s\S]*\| 3 \(=A1\+A2\) \|/)
})

test('grid: capped rows, sheet list, sheet choice, csv', async () => {
  const g = await grid('xlsx', xlsx(300), 'Data')
  assert.deepEqual(g.sheets, ['Data', 'Calc'])
  assert.equal(g.rows.length, 301)
  assert.deepEqual(g.rows[1], ['1', 'row1'])
  assert.deepEqual((await grid('xlsx', xlsx(3), 'Calc')).rows.at(-1), ['3'])
  assert.deepEqual((await grid('csv', csv())).rows, [['a', 'b'], ['1', '2'], ['3', '4']])
  const big = await grid('xlsx', xlsx(50_010), 'Data')
  assert.equal(big.rows.length, 50_000)
  assert.equal(big.truncated, true)
})

test('extract truncates text at 1 MB', async () => {
  const r = await extract('csv', Buffer.from('x'.repeat(MB + 10)))
  assert.ok(r.text.endsWith('\n[Showing the first 1,048,576 characters; the full file is attached]'))
  assert.ok(r.text.length < MB + 80)
})

test('worker: runs under tsx and a slow job times out', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'w-')), 'slow.mjs')
  fs.writeFileSync(f, "import { parentPort } from 'node:worker_threads'; setTimeout(() => parentPort.postMessage({ ok: 1 }), 5000)")
  await assert.rejects(runWorker(f, {}, 100), (e: Error & { code?: string }) => e.code === 'timeout')
  assert.equal((await extract('pdf', hello())).pages, 2)
})

test('blobs: content addressed, sweep removes only unreferenced', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b-'))
  const a = putBlob(root, Buffer.from('one')), a2 = putBlob(root, Buffer.from('one')), b = putBlob(root, Buffer.from('two'))
  assert.equal(a, a2)
  assert.notEqual(a, b)
  assert.equal(readBlob(root, a)!.toString(), 'one')
  assert.equal(readBlob(root, '../etc/passwd'), undefined)
  assert.equal(sweepBlobs(root, new Set([a])), 1)
  assert.equal(readBlob(root, b), undefined)
  assert.equal(readBlob(root, a)!.toString(), 'one')
})

test('extract pdf with a page range reads only those pages and reports the total', async () => {
  const book = pdf(Array.from({ length: 400 }, (_, i) => `Note on page ${i + 1}`))
  const r = await extract('pdf', book, 50_000_000, { from: 339, to: 340, budget: 20_000 })
  assert.equal(r.pages, 400)
  assert.deepEqual(r.pageTexts?.map((t) => t.trim()), ['Note on page 339', 'Note on page 340'])
  assert.equal(r.pageFrom, 339)
  const head = await extract('pdf', pdf(Array.from({ length: 400 }, (_, i) => `p${i + 1} ${'lorem '.repeat(20)}`)), 50_000_000, { from: 1, budget: 2000 })
  assert.equal(head.pages, 400)
  assert.ok(head.pageTexts!.length < 40, `stopped once the budget was full, read ${head.pageTexts!.length}`)
})

test('extract pdf: blank trailing pages asked for by number are blank, not a scan, when earlier pages have text', async () => {
  const doc = pdf(['one', 'two', 'three', null, null])
  const r = await extract('pdf', doc, 50_000_000, { from: 5, to: 5, budget: 20_000 })
  assert.equal(r.pages, 5)
  assert.deepEqual(r.pageTexts?.map((t) => t.trim()), [''])
  assert.ok(!r.warnings.some((w) => /no text layer/.test(w)))
  assert.ok((await extract('pdf', pdf([null, null]), 50_000_000, { from: 2, to: 2, budget: 20_000 })).warnings.some((w) => /no text layer/.test(w)), 'all blank is still a scan')
})
