import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { patchXlsx, PatchUnsupported } from '../renderer/src/plugins/office/xlsxPatch'
import { buildXlsx, deleteRows, insertCols, openModel, renameSheet, setCell, addSheet, deleteSheet, cellAt, shown } from '../renderer/src/plugins/office/sheetModel'
import { parseStyles, parseSheetExtras } from '../renderer/src/plugins/office/sheetStyles'
import { shiftFormula, renameInFormula } from '../renderer/src/plugins/office/sheetFormula'

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><i/><color rgb="FFFF0000"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment horizontal="center" wrapText="1"/></xf></cellXfs></styleSheet>`

/** A workbook with a styled header, a formula, a calc chain and an extra part, built by hand so styles.xml is ours. */
async function fixture(): Promise<Uint8Array> {
  const wb = XLSX.utils.book_new()
  const ws = XLSX.utils.aoa_to_sheet([['Item', 'Qty'], ['Apples', 2], ['Pears', 3]])
  ws['B4'] = { t: 'n', v: 5, f: 'SUM(B2:B3)' }
  ws['!ref'] = 'A1:B4'
  XLSX.utils.book_append_sheet(wb, ws, 'Data')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'Other')
  const zip = await JSZip.loadAsync(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer)
  zip.file('xl/styles.xml', STYLES)
  zip.file('xl/media/keep.bin', new Uint8Array([1, 2, 3, 4]))
  const p = 'xl/worksheets/sheet1.xml'
  zip.file(p, (await zip.file(p)!.async('string')).replace(/<c r="A1"/, '<c r="A1" s="1"'))
  zip.file('xl/calcChain.xml', '<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B4" i="1"/></calcChain>')
  zip.file('[Content_Types].xml', (await zip.file('[Content_Types].xml')!.async('string')).replace('</Types>', '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>'))
  zip.file('xl/_rels/workbook.xml.rels', (await zip.file('xl/_rels/workbook.xml.rels')!.async('string')).replace('</Relationships>', '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>'))
  return zip.generateAsync({ type: 'uint8array' })
}
const text = async (b: Uint8Array, p: string) => (await JSZip.loadAsync(b)).file(p)?.async('string')
const read = (b: Uint8Array) => XLSX.read(b, { type: 'array', cellFormula: true, cellNF: true })

test('style parsing: bold italic colour fill align wrap, and the frozen pane', () => {
  const l = parseStyles(STYLES)
  assert.deepEqual(l[0], {})
  assert.deepEqual(l[1], { bold: true, italic: true, color: '#ff0000', fill: '#ffff00', align: 'center', wrap: true })
  const x = parseSheetExtras('<worksheet><sheetViews><sheetView><pane xSplit="1" ySplit="2" state="frozen"/></sheetView></sheetViews><sheetData><row r="1"><c r="A1" s="1" t="s"><v>0</v></c><c r="B1"/></row></sheetData></worksheet>')
  assert.equal(x.styleOf.get('A1'), 1)
  assert.deepEqual(x.frozen, { rows: 2, cols: 1 })
})

test('patch: number, string, formula, new cell in a new row; other parts keep their bytes; calcChain dropped', async () => {
  const orig = await fixture()
  const out = await patchXlsx(orig, [
    { sheet: 'Data', addr: 'B2', cell: { t: 'n', v: 10 } },
    { sheet: 'Data', addr: 'A3', cell: { t: 's', v: ' Quinces ' } },
    { sheet: 'Data', addr: 'B4', cell: { t: 'n', v: 13 }, f: 'SUM(B2:B3)' },
    { sheet: 'Data', addr: 'C7', cell: { t: 'b', v: true } },
  ])
  const wb = read(out), ws = wb.Sheets.Data!
  assert.equal(ws.B2!.v, 10); assert.equal(ws.A3!.v, ' Quinces '); assert.equal(ws.B4!.f, 'SUM(B2:B3)'); assert.equal(ws.B4!.v, 13); assert.equal(ws.C7!.v, true)
  for (const part of ['xl/styles.xml', 'xl/media/keep.bin', 'xl/worksheets/sheet2.xml']) assert.equal(await text(out, part), await text(orig, part), part)
  assert.match((await text(out, 'xl/worksheets/sheet1.xml'))!, /<c r="A1" s="1"/) // the style attribute survives
  const z = await JSZip.loadAsync(out)
  assert.equal(z.file('xl/calcChain.xml'), null)
  assert.doesNotMatch((await text(out, '[Content_Types].xml'))!, /calcChain/)
  assert.doesNotMatch((await text(out, 'xl/_rels/workbook.xml.rels'))!, /calcChain/)
  assert.match((await text(out, 'xl/workbook.xml'))!, /fullCalcOnLoad="1"/)
})

test('patch: a plain value edit leaves the calc chain alone, clearing removes content but keeps the style', async () => {
  const orig = await fixture()
  const out = await patchXlsx(orig, [{ sheet: 'Data', addr: 'A1', cell: null }, { sheet: 'Data', addr: 'B2', cell: { t: 'n', v: 7 } }])
  assert.ok((await JSZip.loadAsync(out)).file('xl/calcChain.xml'))
  const xml = (await text(out, 'xl/worksheets/sheet1.xml'))!
  assert.match(xml, /<c r="A1" s="1"\/>|<c r="A1" s="1"><\/c>/)
  assert.equal(read(out).Sheets.Data!.A1, undefined)
})

test('patch refuses to orphan a shared formula', async () => {
  const zip = await JSZip.loadAsync(await fixture())
  zip.file('xl/worksheets/sheet1.xml', (await zip.file('xl/worksheets/sheet1.xml')!.async('string')).replace(/<c r="B4"[^>]*>.*?<\/c>/, '<c r="B4"><f t="shared" ref="B4:B5" si="0">B2*2</f><v>4</v></c>'))
  await assert.rejects(patchXlsx(await zip.generateAsync({ type: 'uint8array' }), [{ sheet: 'Data', addr: 'B4', cell: { t: 'n', v: 1 } }]), PatchUnsupported)
})

test('model: edit recalculates dependents and the save patches them in place', async () => {
  const orig = await fixture()
  const m = await openModel(orig, 'a.xlsx')
  assert.equal(m.editable, true)
  assert.equal(shown(cellAt(m.wb.Sheets.Data, 'B4')), '5')
  setCell(m, 'Data', 'B2', '10')
  assert.equal(cellAt(m.wb.Sheets.Data, 'B4')!.v, 13)
  const out = await buildXlsx(m)
  assert.equal(await text(out, 'xl/styles.xml'), STYLES)
  const ws = read(out).Sheets.Data!
  assert.equal(ws.B2!.v, 10); assert.equal(ws.B4!.v, 13); assert.equal(ws.B4!.f, 'SUM(B2:B3)')
})

test('model: formulas typed in, text and bool parsing, error values, cross-sheet', async () => {
  const m = await openModel(await fixture(), 'a.xlsx')
  setCell(m, 'Data', 'C1', '=B2+B3')
  assert.equal(cellAt(m.wb.Sheets.Data, 'C1')!.v, 5)
  setCell(m, 'Data', 'C2', '=1/0')
  assert.equal(cellAt(m.wb.Sheets.Data, 'C2')!.t, 'e')
  assert.equal(shown(cellAt(m.wb.Sheets.Data, 'C2')), '#DIV/0!')
  setCell(m, 'Other', 'A2', '=Data!B2*2')
  assert.equal(cellAt(m.wb.Sheets.Other, 'A2')!.v, 4)
  setCell(m, 'Data', 'C3', 'true')
  assert.equal(cellAt(m.wb.Sheets.Data, 'C3')!.v, true)
  setCell(m, 'Data', 'B2', '1,000')
  assert.equal(cellAt(m.wb.Sheets.Other, 'A2')!.v, 2000)
  const out = await buildXlsx(m)
  const ws = read(out).Sheets.Data!
  assert.equal(ws.C1!.f, 'B2+B3'); assert.equal(ws.C2!.t, 'e')
})

test('model: structural edits fall back to a rewrite that round-trips values and fixes formulas', async () => {
  const m = await openModel(await fixture(), 'a.xlsx')
  deleteRows(m, 'Data', 1) // drops "Apples"
  assert.equal(m.structural, true)
  assert.equal(cellAt(m.wb.Sheets.Data, 'A2')!.v, 'Pears')
  assert.equal(cellAt(m.wb.Sheets.Data, 'B3')!.f, 'SUM(B2:B2)') // B2:B3 lost its first row
  assert.equal(cellAt(m.wb.Sheets.Data, 'B3')!.v, 3)
  insertCols(m, 'Data', 0)
  assert.equal(cellAt(m.wb.Sheets.Data, 'B2')!.v, 'Pears')
  renameSheet(m, 'Data', 'Stock')
  addSheet(m)
  assert.equal(m.wb.SheetNames.length, 3)
  deleteSheet(m, 'Other')
  const wb = read(await buildXlsx(m))
  assert.deepEqual(wb.SheetNames, ['Stock', 'Sheet3'])
  assert.equal(wb.Sheets.Stock!.B2!.v, 'Pears')
  assert.equal(wb.Sheets.Stock!.C3!.f, 'SUM(C2:C2)')
})

test('formula shifting', () => {
  assert.equal(shiftFormula('A1+B$5+SUM(C2:C9)', 'S', { sheet: 'S', axis: 'row', at: 3, by: 2 }), 'A1+B$7+SUM(C2:C11)')
  assert.equal(shiftFormula('B3+"B3"', 'S', { sheet: 'S', axis: 'row', at: 2, by: -1 }), '#REF!+"B3"')
  assert.equal(shiftFormula('Other!A5+A5', 'S', { sheet: 'Other', axis: 'row', at: 0, by: 1 }), 'Other!A6+A5')
  assert.equal(shiftFormula('SUM(A1:C1)', 'S', { sheet: 'S', axis: 'col', at: 1, by: -1 }), 'SUM(A1:B1)')
  assert.equal(renameInFormula("Old!A1+'Old'!B2", 'Old', 'New sheet'), "'New sheet'!A1+'New sheet'!B2")
})

test('odd files: garbage and oversize give readable errors; .xls opens view-only', async () => {
  await assert.rejects(openModel(new Uint8Array(30 * 1024 * 1024), 'big.xlsx'), /too big/)
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[1]]), 'S')
  const m = await openModel(new Uint8Array(XLSX.write(wb, { bookType: 'xls', type: 'array' }) as ArrayBuffer), 'old.xls')
  assert.equal(m.editable, false)
})
