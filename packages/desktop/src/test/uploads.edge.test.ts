import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkUpload, displayName, fmtSize, kindOfName, viewerFor, ACCEPT } from '../renderer/src/lib/uploads'
import { visibleRows } from '../renderer/src/lib/sheet'
import { containsMath, mermaidClosed, prepMath } from '../renderer/src/lib/md'

const MB = 1048576
const none = { count: 0, total: 0 }

test('kindOfName: case, dots, no extension, lookalikes', () => {
  assert.equal(kindOfName('Report.FINAL.Pdf'), 'pdf')
  assert.equal(kindOfName('pdf'), undefined)
  assert.equal(kindOfName('.pdf'), 'pdf')
  assert.equal(kindOfName('a.pdf.exe'), undefined)
  assert.equal(kindOfName('a.pdfx'), undefined)
  assert.equal(kindOfName(''), undefined)
  assert.equal(kindOfName('x.svg'), undefined)
  assert.equal(kindOfName('x.html'), undefined)
  assert.equal(kindOfName('x.pptx'), undefined)
  assert.ok(!ACCEPT.includes('.svg') && !ACCEPT.includes('.html'))
})

test('checkUpload: exact boundaries pass, one byte over fails, empty files are left to the server', () => {
  for (const [n, max] of [['a.pdf', 32 * MB], ['a.docx', 10 * MB], ['a.xlsx', 10 * MB], ['a.xls', 10 * MB], ['a.csv', MB], ['a.png', 5 * MB], ['a.md', MB]] as const) {
    assert.equal(checkUpload({ name: n, size: max }, none).ok, true, n)
    assert.equal(checkUpload({ name: n, size: max + 1 }, none).ok, false, n)
  }
  assert.equal(checkUpload({ name: 'a.md', size: 0 }, none).ok, true)
  assert.equal(checkUpload({ name: 'a.pdf', size: 20 * MB }, { count: 9, total: 20 * MB }).ok, true)
  assert.equal(checkUpload({ name: 'a.pdf', size: 20 * MB + 1 }, { count: 9, total: 20 * MB }).ok, false)
  assert.equal(checkUpload({ name: 'a.pdf', size: 1 }, { count: 10, total: 0 }).ok, false)
})

test('checkUpload: unsupported beats count and size; the message names the type list', () => {
  const v = checkUpload({ name: 'a.exe', size: 99 * MB }, { count: 10, total: 99 * MB })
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

test('prepMath: unbalanced and odd dollars never throw and never eat text', () => {
  for (const s of ['$', '$$', '$$$', 'a $ b', '$$ unclosed', '\\(', '\\[', 'cost $5, $10 and $x$ ok', '$x$$y$', '```\n$\n', '~~~\n$a$\n~~~\n$b$', '']) {
    const out = prepMath(s)
    assert.equal(typeof out, 'string')
    assert.equal(out.replace(/\\/g, '').replace(/\n/g, '').replace(/\$/g, ''), s.replace(/\\/g, '').replace(/\n/g, '').replace(/\$/g, ''), `text preserved for ${JSON.stringify(s)}`)
  }
  assert.equal(prepMath('~~~\n$a$\n~~~\n$b$'), '~~~\n$a$\n~~~\n$b$')
  assert.equal(prepMath('$5'), '\\$5')
  assert.equal(prepMath('a $ b'), 'a \\$ b')
  assert.equal(prepMath('$$ unclosed'), '\\$\\$ unclosed')
})

test('prepMath is idempotent on its own output', () => {
  for (const s of ['I have $5 and $6', 'Area $\\pi r^2$', '\\(a\\) \\[b\\]', '`$x`']) assert.equal(prepMath(prepMath(s)), prepMath(s), s)
})

test('prepMath: a pathological long line finishes quickly', () => {
  const t = Date.now()
  prepMath(`${'$a '.repeat(20_000)}`)
  prepMath(`$${'x '.repeat(20_000)}`)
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
