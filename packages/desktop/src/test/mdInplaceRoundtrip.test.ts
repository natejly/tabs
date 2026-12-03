import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { getSchema, type JSONContent } from '@tiptap/core'
import { Node as PMNode } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { TaskList } from '@tiptap/extension-task-list'
import { TaskItem } from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { mdToDoc, docToMd, isRawTypeNode, SOURCE_ATTRS, type MdMeta } from '../renderer/src/lib/mdInplace/index'
import { sourceAttrsExtension, RawBlockBase, InplaceImage, InplaceCode, InlineMathBase, BlockMathBase } from '../renderer/src/lib/mdInplace/schema'

const schema = getSchema([StarterKit.configure({ code: false }), InplaceCode, TaskList, TaskItem.configure({ nested: true }), Table, TableRow, TableHeader, TableCell, InplaceImage, RawBlockBase, InlineMathBase, BlockMathBase, sourceAttrsExtension])
const check = (doc: JSONContent): void => { PMNode.fromJSON(schema, doc).check() }

const rt = (s: string): { doc: JSONContent; meta: MdMeta } => {
  const r = mdToDoc(s)
  check(r.doc)
  assert.equal(docToMd(r.doc, r.meta), s)
  return r
}
const types = (s: string): string[] => mdToDoc(s).doc.content!.map((n) => n.type!)
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

const BIG_FENCE = '```ts\n' + Array.from({ length: 4000 }, (_, i) => `const v${i} = ${i} // \`tick\``).join('\n') + '\n```\n'

const CORPUS: Record<string, string> = {
  empty: '',
  whitespaceOnly: ' \n\n  \n',
  onlyNewlines: '\n\n\n',
  noTrailingNewline: '# T\n\npara',
  manyTrailingNewlines: '# T\n\npara\n\n\n\n',
  leadingBlankLines: '\n\n# T\n\npara\n',
  bom: '﻿# T\n\npara\n',
  bomCrlf: '﻿# T\r\n\r\npara\r\n',
  crlf: '# T\r\n\r\npara line\r\ncontinued\r\n\r\n- a\r\n- b\r\n\r\n```js\r\nx\r\ny\r\n```\r\n',
  mixedEol: '# T\r\n\r\npara\n\nsecond\r\nline\n\n- a\r\n- b\n',
  gaps: 'a\n\n\nb\n\n\n\n\nc\n',
  tightBlocks: '# H\npara\n- l\n> q\n',
  tabs: 'para\n\n\t- tabbed\n\n-\ttab bullet\n\n- a\n\t- nested with tab\n',
  nested4: '- a\n    - b\n        - c\n- d\n',
  nested2: '- a\n  - b\n    - c\n- d\n',
  nestedOrdered: '1. one\n   1. sub\n   2. sub2\n2. two\n',
  incrementStyles: '1. a\n1. b\n1. c\n\n3. x\n4. y\n',
  looseList: '- a\n\n- b\n\n  para in b\n\n- c\n',
  bulletStyles: '* star\n* star2\n\n+ plus\n+ plus2\n\n- dash\n',
  tasks: '- [ ] todo\n- [x] done\n  - [ ] sub\n',
  mixedTasks: '- [ ] todo\n- plain\n',
  frontMatter: '---\ntitle: x\ntags: [a, b]\n---\n\n# Body\n',
  frontMatterCrlf: '---\r\ntitle: x\r\n---\r\n\r\n# Body\r\n',
  tomlFront: '+++\ntitle = "x"\n+++\n\ntext\n',
  html: '<div align="center">\n  <img src="x.png">\n</div>\n\ntext <b>inline</b> html\n\n<!-- comment -->\n',
  footnotes: 'Text[^1] here.\n\n[^1]: The note\n    continues.\n',
  refLinks: 'See [the docs][docs] and [other].\n\n[docs]: https://example.com "Title"\n[other]: <https://x.y>\n',
  autolinks: 'Visit <https://example.com> or https://bare.example.com/path and <me@example.com>.\n',
  hardBreaks: 'two spaces  \nnext\\\nbackslash\n',
  hrStyles: 'a\n\n***\n\nb\n\n___\n\nc\n\n- - -\n\nd\n\n----------\n',
  setext: 'Title\n=====\n\nSub\n---\n\ntext\n',
  emoji: '# Launch :rocket: \u{1F680}\n\nPlain \u{1F468}‍\u{1F469}‍\u{1F467} family and café 中文.\n',
  imageWidth: '![diagram|320](img/a.png)\n\n![alt with | pipe|100](b.png "Title")\n\n[![badge](https://img/x.svg)](https://link)\n',
  inlineMarks: 'a *em* _em2_ **strong** __strong2__ ~~del~~ `code` ***both*** [link](http://x "t") **bold `code` in** [`code link`](u)\n',
  escapes: 'Literal \\# not heading, \\* star, 1\\. not list, a\\_b, \\[x\\], \\<tag\\>\n\n&amp; &lt; &copy;\n',
  tableAligned: '| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n',
  tablePlain: '| a | b |\n|---|---|\n| 1 | 2 |\n| x \\| y | z |\n',
  tableRagged: '| a | b |\n|---|---|\n| only |\n',
  tableNoPipesOuter: 'a | b\n--|--\n1 | 2\n',
  fences: '```js\nx\n```\n\n~~~py\ny\n~~~\n\n````md\n```\ninner\n```\n````\n\n    indented code\n\n```\nno lang\n```\n',
  fenceInfo: '```ts title="a.ts" {1,3}\nx\n```\n',
  unterminatedFence: 'text\n\n```js\nlet a\n\nlet b',
  mermaid: '```mermaid\ngraph TD\n  A-->B\n```\n',
  math: 'Inline $x^2$ math.\n\n$$\ny = mx + b\n$$\n',
  blockquotes: '> quote\n> more\n>\n> - list in quote\n>\n> > nested\n\n> lazy\ncontinuation\n',
  linkRefDefOnly: '[a]: http://a\n',
  longFence: BIG_FENCE,
  kitchenSink: '# Doc\n\nIntro with `code` and a [link](x).\n\n- a\n  - b\n\n| h |\n|---|\n| c |\n\n> q\n\n---\n\n```\nz\n```\n',
}

test('corpus round-trips byte-identical and validates against a headless Tiptap schema', () => {
  assert.ok(Object.keys(CORPUS).length >= 25)
  for (const [name, s] of Object.entries(CORPUS)) {
    try { rt(s) } catch (e) { throw new Error(`corpus "${name}": ${(e as Error).message}`) }
  }
})

test('meta: eol, lead, trail', () => {
  assert.equal(mdToDoc(CORPUS.crlf!).meta.eol, '\r\n')
  assert.equal(mdToDoc(CORPUS.mixedEol!).meta.eol, '\n')
  assert.equal(mdToDoc(CORPUS.gaps!).meta.eol, '\n')
  assert.equal(mdToDoc(CORPUS.bom!).meta.lead, '﻿')
  assert.equal(mdToDoc('\n\n# x\n').meta.lead, '\n\n')
  assert.equal(mdToDoc('# x\n\n\n').meta.trail, '\n\n\n')
  assert.equal(mdToDoc('# x').meta.trail, '')
  assert.equal(mdToDoc(CORPUS.frontMatter!).meta.lead, '')
  assert.deepEqual(SOURCE_ATTRS, ['_src', '_sig', '_gap'])
})

test('gaps are kept raw per block', () => {
  const { doc } = mdToDoc(CORPUS.gaps!)
  assert.deepEqual(doc.content!.map((n) => n.attrs!._gap), ['\n\n\n', '\n\n\n\n\n', ''])
  assert.deepEqual(mdToDoc('a\r\n\r\nb\r\n').doc.content!.map((n) => n.attrs!._gap), ['\r\n\r\n', ''])
})

test('which constructs convert natively and which lock raw', () => {
  const t = types
  assert.deepEqual(t('# a\n\npara\n'), ['heading', 'paragraph'])
  assert.deepEqual(t('Title\n===\n'), ['heading'])
  assert.deepEqual(t(CORPUS.nested4!), ['bulletList'])
  assert.deepEqual(t(CORPUS.nestedOrdered!), ['orderedList'])
  assert.deepEqual(t(CORPUS.tasks!), ['taskList'])
  assert.deepEqual(t(CORPUS.tablePlain!), ['table'])
  assert.deepEqual(t(CORPUS.tableAligned!), ['table'])
  assert.deepEqual(t(CORPUS.fences!), ['codeBlock', 'codeBlock', 'codeBlock', 'codeBlock', 'codeBlock'])
  assert.deepEqual(t(CORPUS.blockquotes!), ['blockquote', 'blockquote'])
  assert.deepEqual(t(CORPUS.imageWidth!), ['paragraph', 'paragraph', 'paragraph'])
  assert.deepEqual(t(CORPUS.inlineMarks!), ['paragraph'])
  assert.deepEqual(t(CORPUS.autolinks!), ['paragraph'])
  assert.deepEqual(t(CORPUS.hardBreaks!), ['paragraph'])
  assert.deepEqual(t(CORPUS.hrStyles!).filter((x) => x === 'horizontalRule').length, 4)
  // raw
  assert.deepEqual(t(CORPUS.frontMatter!), ['rawBlock', 'heading'])
  assert.deepEqual(t(CORPUS.tomlFront!), ['rawBlock', 'paragraph'])
  assert.deepEqual(t(CORPUS.html!), ['rawBlock', 'rawBlock', 'rawBlock'])
  assert.deepEqual(t(CORPUS.footnotes!), ['rawBlock', 'rawBlock'])
  assert.deepEqual(t(CORPUS.refLinks!), ['rawBlock', 'rawBlock', 'rawBlock'])
  assert.deepEqual(t(CORPUS.linkRefDefOnly!), ['rawBlock'])
  assert.deepEqual(t(CORPUS.math!), ['paragraph', 'blockMath']) // math renders in place now, no longer locked raw
  assert.deepEqual(t(CORPUS.mermaid!), ['rawBlock'])
  assert.deepEqual(t(CORPUS.mixedTasks!), ['rawBlock'])
  assert.ok(isRawTypeNode(mdToDoc('<b>x</b>\n').doc.content![0]!))
  // attrs
  const code = mdToDoc('```ts title="a.ts"\nx\n```\n').doc.content![0]!
  assert.equal(code.attrs!.language, 'ts title="a.ts"')
  const img = mdToDoc('![w|320](a.png "T")\n').doc.content![0]!.content![0]!
  assert.deepEqual(img.attrs, { src: 'a.png', alt: 'w|320', title: 'T' })
  assert.equal(mdToDoc('3. a\n4. b\n').doc.content![0]!.attrs!.start, 3)
})

// Replace the block at `idx` with `edit(block)`, then assert exactly that block's source bytes changed.
function editOnly(src: string, idx: number, edit: (b: JSONContent) => JSONContent | JSONContent[], expectNew: string): string {
  const { doc, meta } = rt(src)
  const orig = doc.content![idx]!.attrs!._src as string
  const d = clone(doc)
  const repl = edit(d.content![idx]!)
  d.content!.splice(idx, 1, ...(Array.isArray(repl) ? repl : [repl]))
  check(d)
  const out = docToMd(d, meta)
  const at = src.indexOf(orig)
  assert.equal(out, src.slice(0, at) + expectNew + src.slice(at + orig.length))
  return out
}

const SAMPLE = '---\ntitle: x\n---\n\n# Title\n\nFirst para with *em*.\n\n\n<div class="x">\n  raw\n</div>\n\nNote[^1]\n\n[^1]: footnote\n\n- a\n- b\n  - c\n\nTasks:\n\n- [ ] t1\n- [x] t2\n\n| h1 | h2 |\n|----|----|\n| a  | b  |\n\n```js\ncode\n```\n\n> quote\n'
const asCrlf = (s: string): string => s.replace(/\n/g, '\r\n')
const setText = (p: JSONContent, text: string): JSONContent => ({ ...p, content: [{ type: 'text', text }] })

for (const [label, conv] of [['LF', (s: string) => s], ['CRLF', asCrlf]] as const) {
  test(`edits touch only the edited block (${label})`, () => {
    const S = conv(SAMPLE)
    const nl = (s: string): string => conv(s)
    const idx = (type: string, n = 0): number => mdToDoc(S).doc.content!.map((b) => b.type).flatMap((t, i) => (t === type ? [i] : []))[n]!
    // paragraph text, including a char that must be escaped
    editOnly(S, idx('paragraph', 0), (p) => setText(p, '# not heading'), nl('\\# not heading'))
    // add a list item
    editOnly(S, idx('bulletList'), (l) => { const x = clone(l); x.content!.push({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'd' }] }] }); return x }, nl('- a\n- b\n  - c\n- d'))
    // toggle task
    editOnly(S, idx('taskList'), (l) => { const x = clone(l); x.content![0]!.attrs!.checked = true; return x }, nl('- [x] t1\n- [x] t2'))
    // change a table cell
    editOnly(S, idx('table'), (t) => { const x = clone(t); x.content![1]!.content![0]!.content = [{ type: 'paragraph', content: [{ type: 'text', text: 'ZZ' }] }]; return x }, nl('| h1 | h2 |\n| -- | -- |\n| ZZ | b  |'))
  })
}

const para = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const strip = (n: JSONContent): JSONContent => {
  const { _src, _sig, _gap, ...attrs } = (n.attrs ?? {}) as Record<string, unknown>
  void _src; void _sig; void _gap
  return { ...n, ...(Object.keys(attrs).length ? { attrs } : { attrs: undefined }), content: n.content?.map(strip) }
}
const shape = (s: string): unknown => JSON.parse(JSON.stringify(mdToDoc(s).doc.content!.map(strip)))

test('inserted heading and appended block: neighbours untouched, result reparses', () => {
  const { doc, meta } = rt(SAMPLE)
  const d = clone(doc)
  d.content!.splice(1, 0, { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'New *one*' }] })
  d.content!.push(para('tail'))
  check(d)
  const out = docToMd(d, meta)
  const s = mdToDoc(SAMPLE)
  const a = s.doc.content!
  assert.equal(out, meta.lead + a[0]!.attrs!._src + a[0]!.attrs!._gap + '## New \\*one\\*\n\n' + SAMPLE.slice(SAMPLE.indexOf('# Title')).replace(/\n$/, '') + '\n\ntail\n')
  assert.equal((shape(out) as JSONContent[])[1]!.attrs!.level, 2)
})

test('deleting and emptying blocks', () => {
  const { doc, meta } = rt('a\n\nb\n\nc\n')
  const d = clone(doc)
  d.content!.splice(1, 1)
  assert.equal(docToMd(d, meta), 'a\n\nc\n')
  d.content!.push({ type: 'paragraph' }) // editor's trailing empty paragraph writes nothing
  assert.equal(docToMd(d, meta), 'a\n\nc\n')
})

test('tight gaps survive when neighbours are untouched, widen when a block is edited', () => {
  const { doc, meta } = rt('# H\npara\n- l\n')
  assert.equal(docToMd(doc, meta), '# H\npara\n- l\n')
  const d = clone(doc)
  d.content![1] = para('changed')
  assert.equal(docToMd(d, meta), '# H\n\nchanged\n\n- l\n')
})

test('edited paragraph escapes markdown-significant text', () => {
  const { doc, meta } = rt('x\n')
  for (const [typed, expectSer] of [['# h', '\\# h'], ['- item', '\\- item'], ['1. n', '1\\. n'], ['> q', '\\> q'], ['a_b_c', 'a_b_c'], ['*x*', '\\*x\\*'], ['<div>', '\\<div>'], ['[a](b)', '\\[a]\\(b)']] as const) {
    const d = clone(doc)
    d.content![0] = setText(d.content![0]!, typed)
    const out = docToMd(d, meta)
    assert.equal(out, expectSer + '\n', typed)
    const back = mdToDoc(out).doc.content![0]!
    assert.equal(back.type, 'paragraph')
    assert.equal(back.content![0]!.text, typed)
  }
})

test('marks serialize with the block\'s own emphasis style', () => {
  const { doc, meta } = rt('hello _there_ world\n')
  const d = clone(doc)
  d.content![0]!.content!.push({ type: 'text', text: ' bold', marks: [{ type: 'bold' }] })
  assert.equal(docToMd(d, meta), 'hello _there_ world **bold**\n')
})

test('nested list edit keeps nesting; list style follows the source', () => {
  const src = '* top\n    * deep\n    * deeper\n* two\n'
  const { doc, meta } = rt(src)
  const d = clone(doc)
  const nested = d.content![0]!.content![0]!.content![1]!
  nested.content!.push({ type: 'listItem', content: [para('added')] })
  const out = docToMd(d, meta)
  assert.equal(out, '* top\n  * deep\n  * deeper\n  * added\n* two\n')
  assert.deepEqual(shape(out), shape('* top\n  * deep\n  * deeper\n  * added\n* two\n'))
  // ordered list keeps repeated-number style
  const o = rt('1. a\n1. b\n')
  const d2 = clone(o.doc)
  d2.content![0]!.content!.push({ type: 'listItem', content: [para('c')] })
  assert.equal(docToMd(d2, o.meta), '1. a\n1. b\n1. c\n')
})

test('code fences: longer fence when content has backticks, info string kept', () => {
  const { doc, meta } = rt('```ts title="x"\nold\n```\n')
  const d = clone(doc)
  d.content![0]!.content = [{ type: 'text', text: 'a\n```\nb' }]
  const out = docToMd(d, meta)
  assert.equal(out, '````ts title="x"\na\n```\nb\n````\n')
  assert.equal(mdToDoc(out).doc.content![0]!.content![0]!.text, 'a\n```\nb')
  const t = rt('~~~\nx\n~~~\n')
  const d2 = clone(t.doc)
  d2.content![0]!.content = [{ type: 'text', text: 'y' }]
  assert.equal(docToMd(d2, t.meta), '~~~\ny\n~~~\n')
})

test('table edits keep alignment; image alt with |width is kept', () => {
  const { doc, meta } = rt('| a | b |\n|:--|--:|\n| 1 | 2 |\n')
  const d = clone(doc)
  d.content![0]!.content![1]!.content![1]!.content = [para('99')]
  const out = docToMd(d, meta)
  assert.deepEqual(out.split('\n')[1]!.replace(/[ |]/g, ''), ':-' + '-:')
  assert.match(out, /\| 99/)
  const im = rt('![pic|320](a.png)\n')
  const d2 = clone(im.doc)
  d2.content![0]!.content!.push({ type: 'text', text: ' cap' })
  assert.equal(docToMd(d2, im.meta), '![pic|320](a.png) cap\n')
})

test('editing a rawBlock emits its new source verbatim; unedited emits original bytes', () => {
  const { doc, meta } = rt(SAMPLE)
  const d = clone(doc)
  const i = d.content!.findIndex((n) => n.type === 'rawBlock' && String(n.attrs!.source).startsWith('<div'))
  d.content![i]!.attrs!.source = '<div class="y">\n  changed\n</div>'
  assert.equal(docToMd(d, meta), SAMPLE.replace('<div class="x">\n  raw\n</div>', '<div class="y">\n  changed\n</div>'))
  const c = rt(asCrlf(SAMPLE))
  const d2 = clone(c.doc)
  const j = d2.content!.findIndex((n) => n.type === 'rawBlock' && String(n.attrs!.source).startsWith('<div'))
  d2.content![j]!.attrs!.source = 'line1\nline2'
  assert.ok(docToMd(d2, c.meta).includes('line1\r\nline2'))
})

test('CRLF doc stays CRLF after edits, including multi-line fresh blocks', () => {
  const src = '# T\r\n\r\npara\r\n\r\n- a\r\n- b\r\n\r\n```js\r\nx\r\n```\r\n'
  const { doc, meta } = rt(src)
  const d = clone(doc)
  d.content!.push({ type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'one\ntwo' }] })
  d.content![2]!.content!.push({ type: 'listItem', content: [para('c')] })
  d.content![1] = { type: 'paragraph', content: [{ type: 'text', text: 'l1' }, { type: 'hardBreak' }, { type: 'text', text: 'l2' }] }
  const out = docToMd(d, meta)
  assert.ok(!/(?<!\r)\n/.test(out), JSON.stringify(out))
  assert.equal(out, '# T\r\n\r\nl1\\\r\nl2\r\n\r\n- a\r\n- b\r\n- c\r\n\r\n```js\r\nx\r\n```\r\n\r\n```js\r\none\r\ntwo\r\n```\r\n')
})

test('hard breaks keep their two-space style when the block is edited', () => {
  const { doc, meta } = rt('one  \ntwo\n')
  const d = clone(doc)
  d.content![0]!.content!.push({ type: 'text', text: '!' })
  assert.equal(docToMd(d, meta), 'one  \ntwo!\n')
})

test('markdown with soft line breaks keeps them in text', () => {
  const { doc } = rt('wrapped line\nsecond line\n')
  assert.equal(doc.content![0]!.content![0]!.text, 'wrapped line\nsecond line')
})

test('empty doc: typing into the placeholder paragraph works', () => {
  const { doc, meta } = rt('')
  assert.equal(doc.content!.length, 1)
  const d = clone(doc)
  d.content![0] = para('hi')
  assert.equal(docToMd(d, meta), 'hi\n')
  const ws = rt('\n\n')
  assert.equal(docToMd({ type: 'doc', content: [para('x')] }, ws.meta), '\n\nx\n')
})

test('5000-line doc converts quickly and round-trips', () => {
  const chunk = '# Heading\n\nSome *text* with `code` and a [link](http://x.y).\n\n- a\n- b\n  - c\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nlet x = 1\n```\n\n> quote\n\n'
  const lines = chunk.split('\n').length - 1
  const big = chunk.repeat(Math.ceil(5000 / lines))
  const t0 = performance.now()
  const { doc, meta } = mdToDoc(big)
  const t1 = performance.now()
  assert.equal(docToMd(doc, meta), big)
  const t2 = performance.now()
  console.log(`# perf: ${big.split('\n').length} lines, ${doc.content!.length} blocks: mdToDoc ${Math.round(t1 - t0)}ms, docToMd ${Math.round(t2 - t1)}ms`)
  assert.ok(t1 - t0 < 1500, `mdToDoc took ${t1 - t0}ms`)
  assert.ok(t2 - t1 < 500, `docToMd took ${t2 - t1}ms`)
})

test('real repo markdown round-trips byte-identical; report native vs raw', () => {
  const root = path.resolve(import.meta.dirname, '../../../..')
  const files = ['README.md', 'ARCHITECTURE.md', 'CLAUDE.md', 'THIRD_PARTY_NOTICES.md'].map((f) => path.join(root, f))
  const walk = (d: string): void => {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.md')) files.push(p)
    }
  }
  walk(path.join(root, 'docs'))
  let native = 0, raw = 0, n = 0
  for (const f of files) {
    let text: string
    try { text = readFileSync(f, 'utf8') } catch { continue }
    n++
    const { doc, meta } = mdToDoc(text)
    assert.equal(docToMd(doc, meta), text, f)
    check(doc)
    for (const b of doc.content!) (isRawTypeNode(b) ? raw++ : native++)
  }
  const total = native + raw
  console.log(`# real docs: ${n} files, ${total} top-level blocks: ${native} native, ${raw} raw (${((100 * raw) / total).toFixed(1)}% raw)`)
  assert.ok(n >= 10)
  assert.ok(native / total > 0.8)
})

test('fuzz: random fragment soup round-trips byte-identical and yields schema-valid docs', () => {
  const frags = ['# h', '## h2', 'text', 'more *text*', '**b**', '`c`', '- a', '  - b', '    - c', '1. x', '2. y', '- [ ] t', '- [x] u', '> q', '>', '```', '~~~js', '    code', '\t- t', '---', '***', '===', '|a|b|', '|-|-|', '|1|2|', '<div>', '</div>', '$$', '[^1]: n', '[r]: http://x', '[r]', '![i|2](x.png)', 'x  ', 'y\\', '', '', '', '\r', '﻿', '&amp;', '<http://a.b>', '| :-: |', '+++']
  let seed = Number(process.env.FUZZ_SEED ?? 12345)
  const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  for (let i = 0; i < Number(process.env.FUZZ_N ?? 400); i++) {
    const n = 1 + rnd(14)
    const sep = ['\n', '\n\n', '\r\n', '\n'][rnd(4)]!
    const s = Array.from({ length: n }, () => frags[rnd(frags.length)]!).join(sep) + ['', '\n', '\n\n'][rnd(3)]
    try { rt(s) } catch (e) { throw new Error(`fuzz input ${JSON.stringify(s)}: ${(e as Error).message}`) }
  }
})

test('a doc passed through a real PM node (schema defaults added) still serializes byte-identical', () => {
  for (const [name, s] of Object.entries({ ...CORPUS, sample: SAMPLE })) {
    const { doc, meta } = mdToDoc(s)
    const viaPm = PMNode.fromJSON(schema, doc).toJSON() as JSONContent
    assert.equal(docToMd(viaPm, meta), s, name)
  }
})

test('typing into an empty file writes a final newline; clearing it again writes nothing', () => {
  const { meta } = mdToDoc('')
  const para = (t: string): JSONContent => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] })
  assert.equal(docToMd({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] }, para('')] }, meta), '# Title\n')
  assert.equal(docToMd({ type: 'doc', content: [para('')] }, meta), '')
})
