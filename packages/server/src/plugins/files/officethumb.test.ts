import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import { findSoffice, OFFICE_NAME, officePng, type Runner } from './officepdf.js'

const xlsx = () => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Region', 'Units'], ['North', 12]]), 'Sales'); return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })) }

test('office names include legacy and OpenDocument types', () => {
  for (const n of ['a.docx', 'a.doc', 'a.xls', 'a.PPT', 'a.odp', 'a.rtf']) assert.ok(OFFICE_NAME.test(n), n)
  assert.ok(!OFFICE_NAME.test('a.pdf'))
})
test('a failing converter gives no thumbnail, never throws', async () => {
  const bad: Runner = async () => { throw new Error('boom') }
  assert.equal(await officePng('/bin/false', 'a.xlsx', xlsx(), bad), undefined)
})
test('LibreOffice draws the first sheet as a PNG', { skip: !findSoffice() }, async () => {
  const png = await officePng(findSoffice()!, 'sales.xlsx', xlsx())
  assert.ok(png && png.subarray(1, 4).toString() === 'PNG')
})
