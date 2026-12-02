import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import { openModel, cellAt, shown } from '../renderer/src/plugins/office/sheetModel'
import { bigSource, cfEnv, smallSource } from '../renderer/src/plugins/office/sheetSource'
import { CfEngine, parseCf, parseRange, percentile } from '../renderer/src/plugins/office/sheetCond'
import { ctrlJump, fmtStat, firstAfter, hitIndex, prefixSums, rectOf, selectionStats, toTsv, visibleWindow } from '../renderer/src/plugins/office/sheetGeom'
import { colorOf, parseDxfs, parseStyles, parseTheme, tint } from '../renderer/src/plugins/office/sheetStyles'
import { parseXml } from '../renderer/src/plugins/office/xml'
import { makeBigXlsx } from './bigXlsx'

const FIX = join(dirname(fileURLToPath(import.meta.url)), '../../e2e/fixtures/office-fidelity/harbor-sales.xlsx')
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'

test('colours: theme index order, tint lightens and darkens, indexed palette', () => {
  const theme = parseTheme('<a:theme xmlns:a="x"><a:themeElements><a:clrScheme name="t"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="4F81BD"/></a:accent1><a:accent2><a:srgbClr val="C0504D"/></a:accent2></a:clrScheme></a:themeElements></a:theme>')
  const el = (a: string) => parseXml(`<color ${a}/>`).documentElement
  assert.equal(colorOf(el('theme="0"'), theme), '#ffffff') // theme 0 is lt1
  assert.equal(colorOf(el('theme="1"'), theme), '#000000')
  assert.equal(colorOf(el('theme="4"'), theme), '#4f81bd')
  assert.equal(colorOf(el('rgb="FFFF0000"'), theme), '#ff0000')
  assert.equal(colorOf(el('indexed="2"'), theme), '#ff0000')
  assert.equal(colorOf(el('auto="1"'), theme), undefined)
  assert.equal(tint('000000', 0.5), '#808080')
  assert.equal(tint('FFFFFF', -0.5), '#808080')
  assert.equal(tint('FF0000', 0), '#ff0000')
  const light = colorOf(el('theme="4" tint="0.7999"'), theme)!
  assert.ok(parseInt(light.slice(1, 3), 16) > 0xc0 && parseInt(light.slice(5, 7), 16) > 0xe0, light) // pale blue
})

test('styles: fonts, borders, valign, indent, theme fill, number format, dxf', () => {
  const xml = `<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><strike/><sz val="16"/><color theme="4"/><name val="Georgia"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.5"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF112233"/></left><right/><top style="medium"/><bottom style="double"><color indexed="2"/></bottom></border></borders><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="164" fontId="1" fillId="2" borderId="1"><alignment horizontal="right" vertical="top" indent="2" wrapText="1"/></xf></cellXfs><dxfs count="1"><dxf><font><b/><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf></dxfs></styleSheet>`
  const [l0, l1] = parseStyles(xml)
  assert.deepEqual(l0, {})
  assert.equal(l1!.font, 'Georgia'); assert.equal(l1!.size, 16); assert.equal(l1!.bold, true); assert.equal(l1!.strike, true)
  assert.equal(l1!.valign, 'top'); assert.equal(l1!.indent, 2); assert.equal(l1!.align, 'right'); assert.equal(l1!.wrap, true)
  assert.equal(l1!.nf, '"$"#,##0.00')
  assert.deepEqual(l1!.borders!.l, { style: 'thin', color: '#112233' })
  assert.deepEqual(l1!.borders!.t, { style: 'medium', color: '#000000' })
  assert.deepEqual(l1!.borders!.b, { style: 'double', color: '#ff0000' })
  assert.equal(l1!.borders!.r, undefined)
  assert.match(l1!.fill!, /^#[0-9a-f]{6}$/)
  assert.notEqual(l1!.fill, '#4472c4') // the tint changed it
  assert.deepEqual(parseDxfs(xml)[0], { color: '#9c0006', fill: '#ffc7ce', bold: true })
})

const cells = (vals: (number | string | null)[][]) => ({
  rows: vals.length, cols: vals[0]!.length,
  cell: (r: number, c: number) => { const v = vals[r]?.[c]; return v === null || v === undefined || v === '' ? { blank: true } : typeof v === 'number' ? { n: v, blank: false } : { s: v, blank: false } },
  each(r0: number, c0: number, r1: number, c1: number, cb: (r: number, c: number, v: { n?: number; s?: string; blank: boolean }) => void) {
    for (let r = r0; r <= Math.min(r1, vals.length - 1); r++) for (let c = c0; c <= Math.min(c1, vals[0]!.length - 1); c++) { const v = vals[r]![c]; if (v !== null && v !== '') cb(r, c, typeof v === 'number' ? { n: v, blank: false } : { s: v, blank: false }) }
  },
})

test('conditional formats: ranges, colour scales (2 and 3 stops), cellIs, text, top-N, above average, duplicates, priority and stopIfTrue', () => {
  assert.deepEqual(parseRange('B2:D9'), { r0: 1, c0: 1, r1: 8, c1: 3 })
  assert.deepEqual(parseRange('C:C'), { r0: 0, c0: 2, r1: 1_048_575, c1: 2 })
  assert.equal(percentile([1, 2, 3, 4, 5], 50), 3); assert.equal(percentile([10, 20], 25), 12.5)
  const dxfs = [{ fill: '#ffc7ce', color: '#9c0006' }, { fill: '#c6efce' }, { bold: true }]
  const vals = [[1, 'apple', 10], [5, 'Banana', 20], [9, 'apple', 30], [5, '', 40]]
  const block = (sq: string, rule: string) => `<conditionalFormatting sqref="${sq}">${rule}</conditionalFormatting>`
  const run = (xml: string) => new CfEngine(parseCf(xml), dxfs, cells(vals))
  // 3-colour scale on A: min red, 50th percentile yellow, max green
  const s3 = run(block('A1:A4', '<cfRule type="colorScale" priority="1"><colorScale><cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/><color rgb="FFFF0000"/><color rgb="FFFFFF00"/><color rgb="FF00FF00"/></colorScale></cfRule>'))
  assert.equal(s3.at(0, 0)!.fill, '#ff0000'); assert.equal(s3.at(2, 0)!.fill, '#00ff00'); assert.equal(s3.at(1, 0)!.fill, '#ffff00')
  assert.equal(s3.at(0, 1), undefined) // outside the range
  // 2-colour scale interpolates
  const s2 = run(block('C1:C4', '<cfRule type="colorScale" priority="1"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FF000000"/><color rgb="FFFFFFFF"/></colorScale></cfRule>'))
  assert.equal(s2.at(0, 2)!.fill, '#000000'); assert.equal(s2.at(3, 2)!.fill, '#ffffff'); assert.equal(s2.at(1, 2)!.fill, '#555555')
  // cellIs
  const ci = run(block('A1:A4', '<cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>4</formula></cfRule>'))
  assert.equal(ci.at(0, 0), undefined); assert.equal(ci.at(1, 0)!.fill, '#ffc7ce'); assert.equal(ci.at(2, 0)!.color, '#9c0006')
  const bw = run(block('A1:A4', '<cfRule type="cellIs" dxfId="1" priority="1" operator="between"><formula>2</formula><formula>6</formula></cfRule>'))
  assert.equal(bw.at(0, 0), undefined); assert.ok(bw.at(1, 0)); assert.equal(bw.at(2, 0), undefined)
  // text
  const tx = run(block('B1:B4', '<cfRule type="containsText" dxfId="1" priority="1" operator="containsText" text="AN"><formula>NOT(ISERROR(SEARCH("AN",B1)))</formula></cfRule>'))
  assert.equal(tx.at(0, 1), undefined); assert.ok(tx.at(1, 1)) // case-insensitive
  const bg = run(block('B1:B4', '<cfRule type="beginsWith" dxfId="1" priority="1" operator="beginsWith" text="app"/>'))
  assert.ok(bg.at(0, 1)); assert.equal(bg.at(1, 1), undefined)
  // top / bottom N and above average
  const t1 = run(block('A1:A4', '<cfRule type="top10" dxfId="1" priority="1" rank="1"/>'))
  assert.equal(t1.at(0, 0), undefined); assert.ok(t1.at(2, 0))
  const b2 = run(block('A1:A4', '<cfRule type="top10" dxfId="1" priority="1" rank="2" bottom="1"/>'))
  assert.ok(b2.at(0, 0)); assert.ok(b2.at(1, 0)); assert.ok(b2.at(3, 0)); assert.equal(b2.at(2, 0), undefined) // ties at 5 both count
  const tp = run(block('C1:C4', '<cfRule type="top10" dxfId="1" priority="1" rank="50" percent="1"/>'))
  assert.ok(tp.at(3, 2)); assert.ok(tp.at(2, 2)); assert.equal(tp.at(0, 2), undefined)
  const av = run(block('C1:C4', '<cfRule type="aboveAverage" dxfId="1" priority="1"/>'))
  assert.equal(av.at(0, 2), undefined); assert.ok(av.at(2, 2)) // average is 25
  const bl = run(block('C1:C4', '<cfRule type="aboveAverage" dxfId="1" priority="1" aboveAverage="0"/>'))
  assert.ok(bl.at(0, 2)); assert.equal(bl.at(3, 2), undefined)
  // duplicates
  const du = run(block('B1:B4', '<cfRule type="duplicateValues" dxfId="0" priority="1"/>'))
  assert.ok(du.at(0, 1)); assert.ok(du.at(2, 1)); assert.equal(du.at(1, 1), undefined); assert.equal(du.at(3, 1), undefined)
  const un = run(block('B1:B4', '<cfRule type="uniqueValues" dxfId="0" priority="1"/>'))
  assert.ok(un.at(1, 1)); assert.equal(un.at(0, 1), undefined)
  // priority: the lower number wins a conflict, the other still adds what is not set; stopIfTrue ends it
  const both = run(block('A1:A4', '<cfRule type="cellIs" dxfId="1" priority="2" operator="greaterThan"><formula>4</formula></cfRule><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>4</formula></cfRule><cfRule type="cellIs" dxfId="2" priority="3" operator="greaterThan"><formula>4</formula></cfRule>'))
  assert.deepEqual(both.at(2, 0), { fill: '#ffc7ce', color: '#9c0006', bold: true })
  const stop = run(block('A1:A4', '<cfRule type="cellIs" dxfId="0" priority="1" stopIfTrue="1" operator="greaterThan"><formula>4</formula></cfRule><cfRule type="cellIs" dxfId="2" priority="2" operator="greaterThan"><formula>4</formula></cfRule>'))
  assert.deepEqual(stop.at(2, 0), { fill: '#ffc7ce', color: '#9c0006' })
  // data bar
  const db = run(block('C1:C4', '<cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar></cfRule>'))
  assert.ok(db.at(3, 2)!.bar!.pct > db.at(0, 2)!.bar!.pct)
})

test('geometry: prefix sums, hit testing with a frozen block, visible window stays bounded', () => {
  const pos = prefixSums(100_000, (i) => (i % 3 === 0 ? 30 : 20))
  assert.equal(pos[0], 0); assert.equal(pos[3], 30 + 20 + 20)
  assert.equal(firstAfter(pos, 0, 0, 100_000), 0); assert.equal(firstAfter(pos, 30, 0, 100_000), 1); assert.equal(firstAfter(pos, 69.9, 0, 100_000), 2); assert.equal(firstAfter(pos, 70, 0, 100_000), 3)
  // frozen = 2 rows (50px); scroll 1000 px past them
  assert.equal(hitIndex(pos, 100_000, 2, 1000, 10), 0); assert.equal(hitIndex(pos, 100_000, 2, 1000, 49), 1)
  assert.equal(hitIndex(pos, 100_000, 2, 1000, 50), firstAfter(pos, 1050, 2, 100_000))
  const w = visibleWindow(pos, 100_000, 2, 1_000_000, 800)
  assert.ok(w.last - w.first < 70, `${w.last - w.first}`); assert.ok(w.first > 2)
  const top = visibleWindow(pos, 100_000, 2, 0, 800); assert.equal(top.first, 2)
  const end = visibleWindow(pos, 100_000, 0, 1e12, 800); assert.equal(end.last, 99_999)
})

test('keyboard jumps and selection stats', () => {
  const g = [[1, 2, 3, null, 5], [null, null, null, null, null], [7, null, 9, 10, 11]]
  const filled = (r: number, c: number) => g[r]![c] !== null
  assert.deepEqual(ctrlJump(filled, 0, 0, 0, 1, 2, 4), { r: 0, c: 2 }) // run end
  assert.deepEqual(ctrlJump(filled, 0, 2, 0, 1, 2, 4), { r: 0, c: 4 }) // across the gap to the next filled cell
  assert.deepEqual(ctrlJump(filled, 0, 4, 1, 0, 2, 4), { r: 2, c: 4 })
  assert.deepEqual(ctrlJump(filled, 2, 1, 0, 1, 2, 4), { r: 2, c: 2 })
  assert.deepEqual(ctrlJump(filled, 0, 4, 0, 1, 2, 4), { r: 0, c: 4 }) // already at the edge
  assert.deepEqual(ctrlJump(filled, 1, 0, 0, 1, 2, 4), { r: 1, c: 4 }) // empty row: to the edge
  const st = selectionStats((cb) => { for (const v of [1, 2, 'x', 3, null, true]) cb(v, typeof v === 'number') })
  assert.deepEqual(st, { count: 5, numeric: 3, sum: 6, avg: 2, min: 1, max: 3 })
  assert.equal(selectionStats(() => {}).avg, null)
  assert.equal(fmtStat(0.1 + 0.2), '0.3'); assert.equal(fmtStat(1234567.891), '1,234,567.891')
  assert.deepEqual(rectOf({ r: 5, c: 1 }, { r: 2, c: 4 }), { r0: 2, c0: 1, r1: 5, c1: 4 })
  assert.equal(toTsv({ r0: 0, c0: 0, r1: 1, c1: 1 }, (r, c) => (r === 1 && c === 1 ? 'a\tb' : `${r}${c}`)), '00\t01\n10\t"a\tb"')
})

test('the Harbor fixture: frozen pane, hidden row and column, tab colours, conditional formats, drawings, computed formulas', async () => {
  const m = await openModel(new Uint8Array(readFileSync(FIX)), 'harbor-sales.xlsx')
  assert.deepEqual(m.sheets.map((s) => s.name), ['Harbor Sales', 'Targets'])
  const [a, b] = m.sheets as [typeof m.sheets[0], typeof m.sheets[0]]
  assert.deepEqual(a.frozen, { rows: 2, cols: 1 })
  assert.equal(a.tab, '#1f6feb'); assert.equal(b.tab, '#e5883b'); assert.equal(b.grid, false); assert.equal(a.grid, true)
  assert.deepEqual(a.drawings, { charts: 1, images: 1 }); assert.equal(b.drawings, undefined)
  const ws = m.wb.Sheets['Harbor Sales']!
  const src = smallSource(ws, a, 44, 10)
  assert.equal(src.colW(7), 0) // H hidden
  assert.equal(src.rowH(7), 0) // row 8 hidden
  assert.equal(src.colW(6), 238) // wide Notes column
  assert.equal(src.rowH(0), 40) // 30pt title row
  assert.equal(src.merges.length, 1)
  const head = m.looks[a.styleOf.get('A1')!]!
  assert.equal(head.bold, true); assert.equal(head.size, 16); assert.equal(head.fill, '#1f3a5f'); assert.equal(head.color, '#ffffff'); assert.equal(head.align, 'center')
  assert.ok(m.looks[a.styleOf.get('A2')!]!.borders?.b?.style === 'medium')
  assert.equal(shown(cellAt(ws, 'D3')).startsWith('$'), true) // currency
  assert.match(shown(cellAt(ws, 'E3')), /^\d+\.\d%$/) // percent
  assert.match(shown(cellAt(ws, 'F3')), /^\d{1,2} \w{3} 2026$/) // date
  assert.match(shown(cellAt(ws, 'J3')), /^\$[\d,]+\.\d\d$/) // formula without a cached value was computed on open
  assert.match(shown(cellAt(ws, 'D43')), /^\$[\d,]+\.\d\d$/)
  assert.equal(a.cf.length, 3); assert.equal(b.cf.length, 2)
  const eng = new CfEngine(a.cf, m.dxfs, cfEnv(src))
  const fills = new Set<string>()
  for (let r = 2; r < 42; r++) { const x = eng.at(r, 4); if (x?.fill) fills.add(x.fill) }
  assert.ok(fills.size > 10, 'colour scale gives many shades')
  const big = Array.from({ length: 40 }, (_, i) => Number(cellAt(ws, `D${i + 3}`)!.v))
  const idx = big.findIndex((v) => v > 200000)
  if (idx >= 0) assert.equal(eng.at(idx + 2, 3)!.fill, '#c6efce')
  assert.ok(eng.at(2, 8)!.bar)
})

test('a huge sheet opens through the streaming reader and matches SheetJS cell for cell', async () => {
  const bytes = await makeBigXlsx(3000, 6)
  const big = await openModel(bytes, 'big.xlsx', 1000) // threshold low enough to force the big path
  const s = big.sheets[0]!
  assert.ok(s.big); assert.equal(big.editable, false)
  await s.big!.loaded
  assert.equal(s.big!.failed, undefined)
  assert.equal(s.big!.rows, 3000); assert.equal(s.big!.cols, 6); assert.equal(s.big!.rowsRead, 3000)
  assert.deepEqual(s.frozen, { rows: 1, cols: 1 })
  assert.equal(s.big!.colInfo.get(0), 98)
  const ref = XLSX.read(bytes, { type: 'array', cellNF: true }).Sheets['Big']!
  const src = bigSource(s.big!)
  for (const [r, c] of [[0, 0], [0, 5], [1, 0], [1, 1], [2999, 5], [1500, 3], [77, 2]] as [number, number][]) {
    const want = ref[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject
    const got = src.get(r, c)!
    assert.equal(got.v, want.v, `v ${r},${c}`)
    assert.equal(got.w, want.w, `w ${r},${c}`) // #,##0.00 through the same formatter
  }
  assert.equal(src.get(5, 9), undefined)
  let n = 0
  src.each(0, 0, 2999, 5, () => { n++ })
  assert.equal(n, 3000 * 6)
  assert.equal(src.style(1, 1), 1)
})
