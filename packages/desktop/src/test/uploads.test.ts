import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkUpload, displayName, isBinaryFile, kindOfName, viewerFor, ACCEPT, MAX_ATTACHMENTS, SUPPORTED } from '../renderer/src/lib/uploads'
import { visibleRows, rowsHeight } from '../renderer/src/lib/sheet'
import { containsMath, mermaidClosed, prepMath } from '../renderer/src/lib/md'
import { pageCsp } from '../main/remote'

const MB = 1048576
const f = (name: string, size = 10) => ({ name, size })

test('kindOfName and the accept list come from one table', () => {
  assert.equal(kindOfName('A.PDF'), 'pdf')
  assert.equal(kindOfName('b.xls'), 'xlsx')
  assert.equal(kindOfName('c.jpeg'), 'image')
  assert.equal(kindOfName('d.md'), 'text')
  assert.equal(kindOfName('e.pptx'), undefined)
  for (const e of ['.pdf', '.docx', '.xlsx', '.xls', '.csv', '.png', '.webp', '.md', '.json']) assert.ok(ACCEPT.includes(e), e)
})

test('checkUpload: type, size, count, total, with the server messages', () => {
  assert.deepEqual(checkUpload(f('a.pdf', 32 * MB), { count: 0, total: 0 }), { ok: true, kind: 'pdf' })
  assert.deepEqual(checkUpload(f('a.pdf', 32 * MB + 1), { count: 0, total: 0 }), { ok: false, error: 'PDF is too large; max 32 MB' })
  assert.deepEqual(checkUpload(f('a.docx', 10 * MB + 1), { count: 0, total: 0 }), { ok: false, error: 'DOCX is too large; max 10 MB' })
  assert.deepEqual(checkUpload(f('a.csv', 5 * MB + 1), { count: 0, total: 0 }), { ok: false, error: 'CSV is too large; max 5 MB' })
  assert.deepEqual(checkUpload(f('a.md', MB + 1), { count: 0, total: 0 }), { ok: false, error: 'Text file is too large; max 1 MB' })
  const bad = checkUpload(f('a.exe'), { count: 0, total: 0 })
  assert.equal(bad.ok, false)
  assert.ok(!bad.ok && bad.error.includes(SUPPORTED))
  assert.deepEqual(checkUpload(f('a.md'), { count: MAX_ATTACHMENTS, total: 0 }), { ok: false, error: 'At most 10 attachments per message' })
  assert.deepEqual(checkUpload(f('a.pdf', 20 * MB), { count: 1, total: 25 * MB }), { ok: false, error: 'Attachments total at most 40 MB' })
  // photos are downscaled before upload, so a big one is fine
  assert.deepEqual(checkUpload(f('p.png', 30 * MB), { count: 0, total: 0, resizesImages: true }), { ok: true, kind: 'image' })
})

test('viewerFor maps kinds to viewers; only pdf/docx/xlsx/image files are binary', () => {
  assert.equal(viewerFor('pdf'), 'pdf')
  assert.equal(viewerFor('xlsx'), 'sheet')
  assert.equal(viewerFor('csv'), 'sheet')
  assert.equal(viewerFor('image'), 'image')
  assert.equal(viewerFor('docx'), 'text')
  assert.equal(viewerFor('md'), 'text')
  assert.deepEqual(['pdf', 'docx', 'xlsx', 'image', 'csv', 'md', 'txt', 'json'].map(isBinaryFile), [true, true, true, true, false, false, false, false])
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
})

test('prepMath: real math stays, prices and code do not become math', () => {
  assert.equal(prepMath('I have $5 and $6 in my wallet'), 'I have \\$5 and \\$6 in my wallet')
  assert.equal(prepMath('Area is $\\pi r^2$ here'), 'Area is $\\pi r^2$ here')
  assert.equal(prepMath('$$\nE=mc^2\n$$'), '$$\nE=mc^2\n$$')
  assert.equal(prepMath('inline \\(a+b\\) and\n\\[c\\]'), 'inline $a+b$ and\n$$\nc\n$$')
  assert.equal(prepMath('use `$HOME` and $x$'), 'use `$HOME` and $x$')
  assert.equal(prepMath('```sh\necho $PATH $\n```\n$y$'), '```sh\necho $PATH $\n```\n$y$')
  assert.equal(prepMath('it is $5.'), 'it is \\$5.')
  assert.equal(prepMath('already \\$5'), 'already \\$5')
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
