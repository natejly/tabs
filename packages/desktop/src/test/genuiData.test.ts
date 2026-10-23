import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MAX_TABLE_ROWS } from '@boathouse/protocol'
import { GenUi } from '../renderer/src/components/genui/GenUi'
import {
  barGeometry, cellText, drawMath, fmtNumber, KATEX_OPTS, lineGeometry, nextSort, niceScale, normCols, normSeries, pieGeometry, tableView,
} from '../renderer/src/components/genui/logic'

const cols = normCols([{ key: 'name', label: 'Name' }, { key: 'price', label: 'Price', type: 'number', format: 'currency' }, { key: 'day', label: 'Day', type: 'date' }])
const rows = [{ name: 'b', price: 20, day: '2026-03-02' }, { name: 'a', price: 5, day: '2026-03-09' }, { name: 'C', price: 1234.5, day: '2026-01-01' }, { name: 'd', price: null, day: '' }]
const names = (v: { rows: unknown[] }) => v.rows.map((r) => (r as { name: string }).name)

test('sort cycles asc, desc, none', () => {
  let s = nextSort(null, 'price')
  assert.deepEqual(s, { key: 'price', dir: 'asc' })
  s = nextSort(s, 'price'); assert.equal(s?.dir, 'desc')
  assert.equal(nextSort(s, 'price'), null)
  assert.deepEqual(nextSort(s, 'name'), { key: 'name', dir: 'asc' })
})

test('table sorts by type, empties last, in both directions', () => {
  assert.deepEqual(names(tableView(rows, cols, { key: 'price', dir: 'asc' }, '')), ['a', 'b', 'C', 'd'])
  assert.deepEqual(names(tableView(rows, cols, { key: 'price', dir: 'desc' }, '')), ['C', 'b', 'a', 'd'])
  assert.deepEqual(names(tableView(rows, cols, { key: 'day', dir: 'asc' }, '')), ['C', 'b', 'a', 'd'])
  assert.deepEqual(names(tableView(rows, cols, null, '')), ['b', 'a', 'C', 'd'])
})

test('table filter is case-insensitive over displayed text', () => {
  assert.deepEqual(names(tableView(rows, cols, null, 'c')), ['C'])
  assert.deepEqual(names(tableView(rows, cols, null, '$20')), ['b'])
  assert.deepEqual(names(tableView(rows, cols, null, 'mar 9')), ['a'])
})

test('table rows are capped at MAX_TABLE_ROWS and the total reported', () => {
  const many = Array.from({ length: MAX_TABLE_ROWS + 25 }, (_, i) => ({ name: `r${i}` }))
  const v = tableView(many, cols, null, '')
  assert.equal(v.rows.length, MAX_TABLE_ROWS)
  assert.equal(v.total, MAX_TABLE_ROWS + 25)
  assert.ok(v.capped)
  const html = renderToStaticMarkup(createElement(GenUi, { spec: 'root = Table(data.cols, data.rows)', data: { cols: [{ key: 'name', label: 'Name' }], rows: many } }))
  assert.match(html, /Showing 500 of 525 rows/)
  assert.equal((html.match(/<tr>/g) ?? []).length, MAX_TABLE_ROWS + 1)
})

test('number formatting', () => {
  assert.equal(fmtNumber(1234.5), '1,234.5')
  assert.equal(fmtNumber(1234.5, 'currency'), '$1,234.50')
  assert.equal(fmtNumber(0.256, 'percent'), '25.6%')
  assert.equal(fmtNumber(2.5, 'integer'), '3')
  assert.equal(fmtNumber('abc'), 'abc')
  assert.equal(cellText(rows[2], cols[1]!), '$1,234.50')
  assert.equal(cellText(rows[0], cols[2]!), 'Mar 2, 2026')
})

test('niceScale gives round ticks covering the range', () => {
  assert.deepEqual(niceScale(0, 97).ticks, [0, 20, 40, 60, 80, 100])
  assert.deepEqual(niceScale(3, 8).ticks, [3, 4, 5, 6, 7, 8])
  assert.deepEqual(niceScale(0, 1).ticks, [0, 0.2, 0.4, 0.6, 0.8, 1])
  assert.deepEqual(niceScale(-5, 12).ticks, [-5, 0, 5, 10, 15])
  const flat = niceScale(7, 7)
  assert.ok(flat.lo < 7 && flat.hi > 7)
  assert.deepEqual(niceScale(0, 0).ticks.length > 1, true)
  assert.deepEqual(niceScale(NaN, 3).ticks[0], 0)
})

test('bar geometry: heights proportional, negatives hang below the baseline', () => {
  const { labels, series } = normSeries(['a', 'b'], [{ name: 's', values: [10, -5] }, { name: 't', values: [20, null] }])
  const g = barGeometry(labels, series)
  assert.equal(g.bars.length, 3)
  const [a, b, c] = g.bars as [typeof g.bars[0], typeof g.bars[0], typeof g.bars[0]]
  assert.ok(Math.abs(c.h - 2 * a.h) < 1e-6)
  assert.ok(Math.abs(a.y + a.h - g.y(0)) < 1e-6) // positive bar sits on the baseline
  assert.ok(Math.abs(b.y - g.y(0)) < 1e-6) // negative bar hangs from it
  assert.ok(g.bars.every((x) => x.w > 0 && x.h >= 0))
})

test('line geometry: one move per run, gaps break the line', () => {
  const { labels, series } = normSeries(['a', 'b', 'c', 'd'], [{ name: 's', values: [1, 2, null, 4] }])
  const g = lineGeometry(labels, series)
  assert.equal((g.lines[0]!.d.match(/M/g) ?? []).length, 2)
  assert.equal(g.lines[0]!.pts.length, 3)
  assert.ok(g.lines[0]!.pts[1]!.y < g.lines[0]!.pts[0]!.y) // bigger value is higher (smaller y)
})

test('pie geometry: fractions sum to 1, ignores non-positive, single slice is full', () => {
  const s = pieGeometry([1, 3, 0, -2, null], 100, 100, 50)
  assert.equal(s.length, 2)
  assert.ok(Math.abs(s.reduce((a, x) => a + x.frac, 0) - 1) < 1e-9)
  assert.equal(s[1]!.frac, 0.75)
  assert.match(s[1]!.d, /A50 50 0 1 1/) // large arc
  assert.ok(pieGeometry([5], 0, 0, 10)[0]!.full)
  assert.deepEqual(pieGeometry([0, 0], 0, 0, 10), [])
})

test('series are bounded and non-numeric values become gaps', () => {
  const n = normSeries(Array.from({ length: 200 }, (_, i) => i), Array.from({ length: 20 }, () => ({ name: 'x', values: ['<b>', 3] })))
  assert.equal(n.labels.length, 60)
  assert.equal(n.series.length, 8)
  assert.deepEqual(n.series[0]!.values.slice(0, 2), [null, 3])
})

test('chart, stat, code render as plain text', () => {
  const html = renderToStaticMarkup(createElement(GenUi, {
    spec: `root = Stack([Chart("bar", ["<i>q1</i>", "q2"], [{name: "Rev", values: [3, 5]}]), Stat("Total <b>", 1234.5, "USD", "good"), Code("<script>x()</script>", "js")])`,
  }))
  assert.match(html, /<svg/)
  assert.match(html, /<rect/)
  assert.match(html, /1,234\.5/)
  assert.doesNotMatch(html, /<script|<i>|<b>/)
  assert.match(html, /&lt;script&gt;x\(\)&lt;\/script&gt;/)
})

test('KaTeX is called with trust off and cannot throw', () => {
  assert.equal(KATEX_OPTS.trust, false)
  assert.equal(KATEX_OPTS.throwOnError, false)
  assert.equal(KATEX_OPTS.strict, 'ignore')
  let got: { tex: string; o: Record<string, unknown> } | undefined
  drawMath({ render: (tex, _el, o) => { got = { tex, o: o as Record<string, unknown> } } }, 'x'.repeat(5000), {} as HTMLElement)
  assert.equal(got!.o.trust, false)
  assert.equal(got!.o.throwOnError, false)
  assert.equal(got!.tex.length, 2000)
})
