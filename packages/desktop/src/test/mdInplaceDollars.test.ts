import test from 'node:test'
import assert from 'node:assert/strict'
import { getSchema, type JSONContent } from '@tiptap/core'
import { Node as PMNode } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { TaskList } from '@tiptap/extension-task-list'
import { TaskItem } from '@tiptap/extension-task-item'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { mdToDoc, docToMd, type MdMeta } from '../renderer/src/lib/mdInplace/index'
import { sourceAttrsExtension, RawBlockBase, InplaceImage, InplaceCode, InlineMathBase, BlockMathBase } from '../renderer/src/lib/mdInplace/schema'

const schema = getSchema([StarterKit.configure({ code: false }), InplaceCode, TaskList, TaskItem.configure({ nested: true }), Table, TableRow, TableHeader, TableCell, InplaceImage, RawBlockBase, InlineMathBase, BlockMathBase, sourceAttrsExtension])
const rt = (s: string): { doc: JSONContent; meta: MdMeta } => {
  const r = mdToDoc(s)
  PMNode.fromJSON(schema, r.doc).check()
  assert.equal(docToMd(r.doc, r.meta), s)
  return r
}
const walk = (n: JSONContent, f: (n: JSONContent) => void): void => { f(n); (n.content ?? []).forEach((c) => walk(c, f)) }
const find = (doc: JSONContent, type: string): JSONContent[] => { const o: JSONContent[] = []; walk(doc, (n) => { if (n.type === type) o.push(n) }); return o }
const textOf = (n: JSONContent): string => n.text ?? (n.content ?? []).map(textOf).join('')

const ESC1 = 'U.S. health spending reached \\$5.3 trillion in 2024, or 18% of GDP, including \\$467 billion in retail prescription drugs [1]. Sequoia puts outsourced U.S. healthcare revenue-cycle work alone at \\$50–80 billion [3].\n'
const ESC2 = 'The deal was paid \\$82.5 million upfront against potential value of nearly \\$3 billion [7].\n'
const RAW1 = ESC1.replace(/\\\$/g, '$')
const RAW2 = ESC2.replace(/\\\$/g, '$')

for (const [name, src] of Object.entries({ ESC1, ESC2, RAW1, RAW2 })) {
  test(`${name}: currency is plain text, not math or a locked block`, () => {
    const { doc } = rt(src)
    assert.equal(find(doc, 'inlineMath').length + find(doc, 'blockMath').length + find(doc, 'rawBlock').length, 0)
    assert.equal(doc.content![0]!.type, 'paragraph')
    const t = textOf(doc.content![0]!)
    assert.ok(t.includes('$') && !t.includes('\\$'), t)
  })
}

test('escaped dollars read as a literal $', () => {
  assert.match(textOf(mdToDoc(ESC1).doc.content![0]!), /reached \$5\.3 trillion/)
  assert.match(textOf(mdToDoc(ESC2).doc.content![0]!), /\$82\.5 million/)
})

test('Pandoc rules: a closer cannot follow a space or precede a digit', () => {
  for (const s of ['pay $5 or $10\n', 'a $ b $ c\n', 'x $a $ y\n', 'it is $20,000 and $30\n']) assert.equal(find(rt(s).doc, 'inlineMath').length, 0, s)
  assert.equal(find(rt('is $x$5\n').doc, 'inlineMath').length, 0)
})

const MIXED = '# Costs\n\n- spend of $5.3 trillion and $467 billion\n- inline $x^2$ here\n\nPlain $5 and $6 prose.\n\nA span `code with $a$ and $b$` end.\n\n$$\nE = mc^2\n$$\n\n```sh\necho $HOME $PATH\n$x$\n```\n\n> quote \\$1 and \\$2\n'

test('a mixed document round trips byte for byte', () => {
  const { doc } = rt(MIXED)
  assert.equal(find(doc, 'inlineMath').length, 1)
  assert.equal(find(doc, 'blockMath').length, 1)
  assert.equal(find(doc, 'rawBlock').length, 0)
})

test('real math becomes math nodes and round trips', () => {
  const inl = rt('We know $x^2$ and $$y$$ hold.\n').doc
  assert.deepEqual(find(inl, 'inlineMath').map((n) => n.attrs), [{ value: 'x^2', fence: 1 }, { value: 'y', fence: 2 }])
  const blk = rt('$$\nE=mc^2\n$$\n').doc
  assert.equal(blk.content![0]!.type, 'blockMath')
  assert.equal(blk.content![0]!.attrs!.value, 'E=mc^2')
})

test('editing a currency paragraph keeps the dollars as text and never makes math', () => {
  for (const src of [RAW1, ESC1, 'one $5 only\n']) {
    const { doc, meta } = mdToDoc(src)
    const p = JSON.parse(JSON.stringify(doc)) as JSONContent
    const para = p.content![0]!
    para.content!.push({ type: 'text', text: ' Added.' })
    const out = docToMd(p, meta)
    assert.notEqual(out, src)
    const again = mdToDoc(out)
    assert.equal(find(again.doc, 'inlineMath').length, 0)
    assert.equal(find(again.doc, 'rawBlock').length, 0)
    assert.equal(textOf(again.doc.content![0]!), textOf(para))
  }
})

test('editing math keeps its TeX verbatim', () => {
  const { doc, meta } = mdToDoc('a $x_1 * y_2$ b\n')
  const p = JSON.parse(JSON.stringify(doc)) as JSONContent
  p.content![0]!.content!.push({ type: 'text', text: ' more' })
  assert.equal(docToMd(p, meta), 'a $x_1 * y_2$ b more\n')
})
