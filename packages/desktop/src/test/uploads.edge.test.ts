import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { checkUpload, displayName, fmtSize, kindOfName, viewerFor, ACCEPT } from '../renderer/src/lib/uploads'
import { visibleRows } from '../renderer/src/lib/sheet'
import { containsMath, mermaidClosed } from '../renderer/src/lib/md'
import { normalizeMathBlocks } from '../renderer/src/lib/mathBlocks'

const MB = 1048576

test('kindOfName: case, dots, no extension, lookalikes', () => {
  assert.equal(kindOfName('Report.FINAL.Pdf'), 'pdf')
  assert.equal(kindOfName('pdf'), undefined)
  assert.equal(kindOfName('.pdf'), 'pdf')
  assert.equal(kindOfName('a.pdf.exe'), undefined)
  assert.equal(kindOfName('a.pdfx'), undefined)
  assert.equal(kindOfName(''), undefined)
  assert.equal(kindOfName('x.svg'), undefined)
  assert.equal(kindOfName('x.html'), 'text') // html is attachable now: the viewer shows it rendered in a script-less frame, or as source
  assert.equal(kindOfName('x.pptx'), 'pptx')
  assert.ok(!ACCEPT.includes('.svg'))
})

test('checkUpload: no size or count cap, only the type is checked', () => {
  for (const n of ['a.pdf', 'a.docx', 'a.xlsx', 'a.xls', 'a.csv', 'a.png', 'a.md']) assert.equal(checkUpload({ name: n }).ok, true, n)
  assert.equal(checkUpload({ name: 'huge.pdf', size: 5000 * MB } as { name: string }).ok, true)
  const v = checkUpload({ name: 'a.exe' })
  assert.equal(v.ok, false)
  assert.match(!v.ok ? v.error : '', /isn't supported/)
})

test('displayName: bidi, zero-width, empty and path-only names', () => {
  assert.equal(displayName('fdp.\u202Etxt'), 'fdp.txt')
  assert.equal(displayName('\u2066hidden\u2069.pdf'), 'hidden.pdf')
  assert.equal(displayName(''), '')
  assert.equal(displayName('a/b/'), '')
  assert.equal(displayName('C:\\x\\y.docx'), 'y.docx')
  assert.equal(displayName('x'.repeat(41)), `${'x'.repeat(39)}…`)
  assert.equal(displayName('x'.repeat(40)), 'x'.repeat(40))
  assert.ok(displayName(`${'x'.repeat(100)}.verylongext`).length <= 40)
})

test('fmtSize boundaries', () => {
  assert.equal(fmtSize(0), '0 B')
  assert.equal(fmtSize(1023), '1023 B')
  assert.equal(fmtSize(1024), '1.0 KB')
  assert.equal(fmtSize(MB - 1), '1024.0 KB')
  assert.equal(fmtSize(MB), '1.0 MB')
})

test('viewerFor: unknown kinds fall back to text', () => {
  assert.equal(viewerFor('weird' as never), 'text')
})

test('visibleRows: negative scroll, tiny panes, fewer rows than a screen', () => {
  assert.deepEqual(visibleRows({ scrollTop: -500, height: 100, rowH: 20, total: 1000, overscan: 2 }), { start: 0, end: 7 })
  assert.deepEqual(visibleRows({ scrollTop: 0, height: 100, rowH: 20, total: 3, overscan: 8 }), { start: 0, end: 3 })
  assert.deepEqual(visibleRows({ scrollTop: 0, height: 0, rowH: 20, total: 100, overscan: 0 }), { start: 0, end: 0 })
  const w = visibleRows({ scrollTop: 123_456, height: 400, rowH: 22, total: 50_000 })
  assert.ok(w.end - w.start <= 400 / 22 + 18 + 1)
  assert.ok(w.start >= 0 && w.end <= 50_000)
})

test('normalizeMathBlocks: unbalanced and odd dollars never throw and never eat text', () => {
  for (const s of ['$', '$$', '$$$', 'a $ b', '$$ unclosed', '\\(', 'cost $5, $10 and $x$ ok', '$x$$y$', '```\n$\n', '~~~\n$a$\n~~~\n$b$', '']) {
    const out = normalizeMathBlocks(s)
    assert.equal(typeof out, 'string')
    assert.equal(out.replace(/[\\\s$]/g, ''), s.replace(/[\\\s$]/g, ''), `text preserved for ${JSON.stringify(s)}`)
  }
  assert.equal(normalizeMathBlocks('~~~\n$a$\n~~~\n$b$'), '~~~\n$a$\n~~~\n$b$')
  assert.equal(normalizeMathBlocks('$5'), '$5')
  assert.equal(normalizeMathBlocks('a $ b'), 'a $ b')
  assert.equal(normalizeMathBlocks('$$ unclosed'), '$$\nunclosed')
})

test('normalizeMathBlocks is idempotent on its own output', () => {
  for (const s of ['I have $5 and $6', 'Area $\\pi r^2$', '\\(a\\) \\[b\\]', '`$x`']) assert.equal(normalizeMathBlocks(normalizeMathBlocks(s)), normalizeMathBlocks(s), s)
})

test('normalizeMathBlocks: a pathological long line finishes quickly', () => {
  const t = Date.now()
  normalizeMathBlocks(`${'$a '.repeat(20_000)}`)
  normalizeMathBlocks(`$${'x '.repeat(20_000)}`)
  assert.ok(Date.now() - t < 1500, `took ${Date.now() - t} ms`)
})

test('containsMath: false positives are fine, false negatives are not', () => {
  assert.equal(containsMath(''), false)
  assert.equal(containsMath('$$x$$'), true)
  assert.equal(containsMath('no math, even with (parens) and [brackets]'), false)
})

test('mermaidClosed: tilde fences, indented closers, a lone opener', () => {
  const t = 'x\n~~~mermaid\ngraph TD\nA-->B\n~~~'
  assert.equal(mermaidClosed(t, t.length), true)
  const open = 'x\n```mermaid\n'
  assert.equal(mermaidClosed(open, open.length), false)
  const ind = 'x\n```mermaid\ngraph TD\n   ```'
  assert.equal(mermaidClosed(ind, ind.length), true)
  assert.equal(mermaidClosed('', 0), false)
})

const D = '\\text{\\textdollar}'
test('normalizeMathBlocks: \\$ inside inline math cannot close the formula', () => {
  assert.equal(normalizeMathBlocks('\\(p=\\$12\\)'), `$p=${D}12$`)
  assert.equal(normalizeMathBlocks('\\(\\$260\\)'), `$${D}260$`)
  assert.equal(normalizeMathBlocks('$x=\\$5$'), `$x=${D}5$`)
  assert.equal(normalizeMathBlocks('\\[\\boxed{\\$380}\\]'), '$$\n\\boxed{\\$380}\n$$')
  assert.equal(normalizeMathBlocks('`\\$5`'), '`\\$5`')
  assert.equal(normalizeMathBlocks('costs \\$380'), 'costs \\$380')
})

test('inline math with \\$ renders as three formulas with no katex-error and spaces kept', () => {
  const src = 'sets the price at cost, \\(p=\\$12\\), resulting in a retail price of \\(\\$260\\) and sales of 120 units. The maximum fee is \\(\\$28{,}800\\).'
  const h = renderToStaticMarkup(createElement(ReactMarkdown, {
    remarkPlugins: [remarkGfm, remarkMath],
    rehypePlugins: [[rehypeKatex, { trust: false, strict: 'ignore', throwOnError: false }]],
    children: normalizeMathBlocks(src),
  }))
  assert.ok(!h.includes('katex-error'), h)
  assert.ok(h.includes('<annotation encoding="application/x-tex">\\text{\\textdollar}260</annotation>') && /\$<\/span>/.test(h), 'dollar glyph rendered')
  assert.equal(h.split('class="katex"').length - 1, 3)
  for (const w of [', resulting in a retail price of ', ' and sales of 120 units. The maximum fee is ']) assert.ok(h.includes(w), w)
})
