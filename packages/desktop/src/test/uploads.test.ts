import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkUpload, displayName, isBinaryFile, kindOfName, isHtmlName, markdownNotes, viewerFor, ACCEPT, SUPPORTED } from '../renderer/src/lib/uploads'
import { visibleRows, rowsHeight } from '../renderer/src/lib/sheet'
import { containsMath, mermaidClosed } from '../renderer/src/lib/md'
import { normalizeMathBlocks } from '../renderer/src/lib/mathBlocks'
import { pageCsp } from '../main/remote'

const MB = 1048576
const f = (name: string, size = 10) => ({ name, size })

test('kindOfName and the accept list come from one table', () => {
  assert.equal(kindOfName('A.PDF'), 'pdf')
  assert.equal(kindOfName('b.xls'), 'xlsx')
  assert.equal(kindOfName('c.jpeg'), 'image')
  assert.equal(kindOfName('d.md'), 'text')
  assert.equal(kindOfName('e.pptx'), 'pptx')
  assert.equal(kindOfName('e.pptm'), undefined)
  for (const e of ['.pdf', '.docx', '.xlsx', '.xls', '.pptx', '.csv', '.png', '.webp', '.md', '.json']) assert.ok(ACCEPT.includes(e), e)
})

test('checkUpload: type only; 25 files of any size are accepted', () => {
  assert.deepEqual(checkUpload(f('a.pdf')), { ok: true, kind: 'pdf' })
  const many = Array.from({ length: 25 }, (_, i) => checkUpload(f(`f${i}.pdf`, 100 * MB)))
  assert.ok(many.every((v) => v.ok))
  const bad = checkUpload(f('a.exe'))
  assert.equal(bad.ok, false)
  assert.ok(!bad.ok && bad.error.includes(SUPPORTED))
})

test('viewerFor maps kinds to viewers; only pdf/docx/xlsx/image files are binary', () => {
  assert.equal(viewerFor('pdf'), 'pdf')
  assert.equal(viewerFor('xlsx'), 'sheet')
  assert.equal(viewerFor('csv'), 'sheet')
  assert.equal(viewerFor('image'), 'image')
  assert.equal(viewerFor('docx'), 'docx')
  assert.equal(viewerFor('pptx'), 'slides')
  assert.equal(viewerFor('md'), 'text')
  assert.deepEqual(['pdf', 'docx', 'xlsx', 'image', 'csv', 'md', 'txt', 'json'].map(isBinaryFile), [true, true, true, true, false, false, false, false])
  assert.equal(markdownNotes('md', 'Meeting'), true)
  assert.equal(markdownNotes('other', 'Meeting - 2026-10-24.md'), true)
  assert.equal(markdownNotes('text', 'notes.md'), true)
  assert.equal(markdownNotes('pdf', 'a.pdf'), false)
})

test('displayName strips control chars and shortens long names around the extension', () => {
  assert.equal(displayName('a\u0000b‮.pdf'), 'ab.pdf')
  assert.equal(displayName('../../x.pdf'), 'x.pdf')
  const n = displayName(`${'x'.repeat(100)}.pdf`)
  assert.ok(n.length <= 40)
  assert.ok(n.endsWith('.pdf'))
  assert.ok(n.includes('…'))
})

test('sheet window: only visible rows plus overscan, clamped', () => {
  assert.deepEqual(visibleRows({ scrollTop: 0, height: 200, rowH: 20, total: 50_000, overscan: 5 }), { start: 0, end: 15 })
  assert.deepEqual(visibleRows({ scrollTop: 2000, height: 200, rowH: 20, total: 50_000, overscan: 5 }), { start: 95, end: 115 })
  assert.deepEqual(visibleRows({ scrollTop: 10_000_000, height: 200, rowH: 20, total: 100, overscan: 5 }), { start: 85, end: 100 })
  assert.deepEqual(visibleRows({ scrollTop: 0, height: 200, rowH: 20, total: 0, overscan: 5 }), { start: 0, end: 0 })
  assert.equal(rowsHeight(50_000, 20), 1_000_000)
})

test('containsMath is a cheap gate for $, \\( and \\[', () => {
  assert.equal(containsMath('plain text'), false)
  assert.equal(containsMath('costs $5'), true)
  assert.equal(containsMath('\\(x\\)'), true)
  assert.equal(containsMath('\\[x\\]'), true)
  assert.equal(containsMath('```math\nx^2\n```'), true)
})

test('normalizeMathBlocks: real math stays, prices and code do not become math', () => {
  assert.equal(normalizeMathBlocks('I have $5 and $6 in my wallet'), 'I have \\$5 and $6 in my wallet')
  assert.equal(normalizeMathBlocks('Area is $\\pi r^2$ here'), 'Area is $\\pi r^2$ here')
  assert.equal(normalizeMathBlocks('$$\nE=mc^2\n$$'), '$$\nE=mc^2\n$$')
  assert.equal(normalizeMathBlocks('inline \\(a+b\\) and\n\\[c^2\\]'), 'inline $a+b$ and\n$$\nc^2\n$$') // a bracket pair needs a formula signal (`\\[1\\]` is a citation)
  assert.equal(normalizeMathBlocks('use `$HOME` and $x$'), 'use `$HOME` and $x$')
  assert.equal(normalizeMathBlocks('```sh\necho $PATH $\n```\n$y$'), '```sh\necho $PATH $\n```\n$y$')
  assert.equal(normalizeMathBlocks('it is $5.'), 'it is $5.') // no closing dollar, so the parser keeps it literal
  assert.equal(normalizeMathBlocks('already \\$5'), 'already \\$5')
})

test('mermaidClosed: a streaming fence only renders once its closing fence arrived', () => {
  const open = 'text\n```mermaid\ngraph TD\nA-->B'
  assert.equal(mermaidClosed(open, open.length), false)
  const closed = `${open}\n\`\`\`\n`
  assert.equal(mermaidClosed(closed, closed.trimEnd().length), true)
  const more = `${closed}\nand more text after`
  assert.equal(mermaidClosed(more, closed.trimEnd().length), true)
  const second = `${closed}\n\`\`\`mermaid\ngraph LR`
  assert.equal(mermaidClosed(second, second.length), false)
})

test('pageCsp lets pdf.js/mermaid workers and KaTeX fonts load, still no eval', () => {
  const csp = pageCsp('https://h.ts.net')
  assert.match(csp, /worker-src 'self' blob:/)
  assert.match(csp, /font-src 'self'/)
  assert.doesNotMatch(csp, /unsafe-eval/)
  assert.match(csp, /frame-src canvas:$/)
})

test('isHtmlName', () => {
  for (const n of ['a.html', 'A.HTM', 'x.y.html']) assert.ok(isHtmlName(n), n)
  for (const n of ['a.htmlx', 'html', 'a.md', 'a.html.txt']) assert.ok(!isHtmlName(n), n)
})
