import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import { checkZip, detectKind } from './detect.js'
import { ExtractError, extractNow, grid, slidesOf } from './parse.js'
import { MB, SLIDES, ZIP_ENTRY_MAX } from './limits.js'
import { readZip } from './zip.js'
import { csv, docx, pptx, sp, slide, xlsx, zip } from './fixtures/make-fixtures.js'

const ex = (b: Buffer) => extractNow('pptx', b)
const code = (p: Promise<unknown> | (() => unknown)) => (async () => { try { await (typeof p === 'function' ? p() : p) } catch (e) { return (e as ExtractError).code } })()

test('detect pptx: real one passes, fakes and macro variants do not', () => {
  assert.equal(detectKind('a.pptx', pptx()).kind, 'pptx')
  assert.throws(() => detectKind('fake.pptx', docx()), /isn't a real pptx/)
  assert.throws(() => detectKind('fake.pptx', Buffer.from('just plain text, not a deck')), /isn't a real pptx/)
  assert.throws(() => detectKind('a.pptm', pptx()), /isn't supported/)
  assert.throws(() => detectKind('a.pptx', zip({ 'ppt/presentation.xml': 'x' }, 200 * MB)), /zip bomb/)
})

test('pptx extract: presentation order, titles, bullets, table, notes, entities; external links ignored', async () => {
  const r = await ex(pptx())
  assert.equal(r.pages, 2)
  assert.equal(r.text, ['--- slide 1: Welcome ---', '', 'Intro line', '', '--- slide 2: Roadmap & plans ---', '', 'Ship it <soon> éA', 'Second bullet', 'Region\tSales', 'North\t42', '', 'Notes: Say hello first'].join('\n'))
  assert.ok(!r.text.includes('evil.example'))
  assert.deepEqual(r.warnings, [])
  const s = slidesOf(pptx())
  assert.equal(s.total, 2)
  assert.equal(s.slides[1]!.notes, 'Say hello first')
})

test('pptx: garbage or truncated is corrupt, never a crash', async () => {
  assert.equal(await code(ex(pptx({ 'ppt/presentation.xml': '\u0000\u0001 not xml' }))), 'corrupt')
  assert.equal(await code(ex(pptx().subarray(0, 300))), 'corrupt')
  assert.equal(await code(ex(Buffer.from('PK\x03\x04 nope'))), 'corrupt')
})

test('pptx: an entry inflating past the cap is refused by real size, not the declared one', async () => {
  const big = zip({ 'ppt/presentation.xml': '<p:presentation/>', 'ppt/x': Buffer.alloc(ZIP_ENTRY_MAX + MB) }, 10) // declares 10 bytes
  assert.throws(() => readZip(big, { maxEntryBytes: ZIP_ENTRY_MAX, maxTotalBytes: 1e9 }).read('ppt/x'), (e: ExtractError) => e.code === 'limit')
  assert.equal(await code(ex(zip({ 'ppt/presentation.xml': Buffer.alloc(ZIP_ENTRY_MAX + MB, 0x20) }, 10))), 'limit')
})

test('pptx: slides past the cap are partial with a warning; macros are flagged not run', async () => {
  const n = SLIDES.slides + 5
  const ids = Array.from({ length: n }, (_, i) => `<p:sldId id="${300 + i}" r:id="r${i}"/>`).join('')
  const rels = Array.from({ length: n }, (_, i) => `<Relationship Id="r${i}" Type="x/slide" Target="slides/s${i}.xml"/>`).join('')
  const files = Object.fromEntries(Array.from({ length: n }, (_, i) => [`ppt/slides/s${i}.xml`, slide(sp('title', `T${i}`))]))
  const big = pptx({
    ...files,
    'ppt/presentation.xml': `<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst>${ids}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships>${rels}</Relationships>`,
  })
  const r = await ex(big)
  assert.equal(r.pages, n)
  assert.ok(r.text.includes(`--- slide ${SLIDES.slides}: T${SLIDES.slides - 1} ---`) && !r.text.includes(`: T${SLIDES.slides} ---`))
  assert.ok(r.warnings.some((w) => /first 300 of 305 slides/.test(w)))
  assert.ok((await ex(pptx({ 'ppt/vbaProject.bin': 'MZ' }))).warnings.includes('contains macros; they were not run'))
  assert.ok((await extractNow('docx', docx({ 'word/vbaProject.bin': 'MZ' }))).warnings.includes('contains macros; they were not run'))
})

test('xlsx formulas sit next to values; grid carries them; sheet names listed', async () => {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([['item', 'cost'], ['a', 10], ['b', 20], ['c', 30]])
  ws.B5 = { t: 'n', v: 60, f: 'SUM(B2:B4)' }
  ws['!ref'] = 'A1:B5'
  XLSX.utils.book_append_sheet(wb, ws, 'Costs')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[1]]), 'Other')
  const b = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  const r = await extractNow('xlsx', b)
  assert.match(r.text, /^Sheets: Costs, Other\n/)
  assert.match(r.text, /60 \(=SUM\(B2:B4\)\)/)
  const g = grid('xlsx', b)
  assert.equal(g.rows[4]![1], '60')
  assert.equal(g.formulas![4]![1], 'SUM(B2:B4)')
  assert.equal(g.formulas![1]![1], undefined)
  assert.equal(grid('xlsx', xlsx(3), 'Data').formulas, undefined)
  checkZip(b)
})

test('csv: a leading = stays literal text, no formula', async () => {
  const b = Buffer.from('a,b\n=1+1,3\n')
  assert.equal(grid('csv', b).rows[1]![0], '=1+1')
  assert.equal(grid('csv', b).formulas, undefined)
  assert.ok(!(await extractNow('csv', csv())).text.includes('(='))
})
