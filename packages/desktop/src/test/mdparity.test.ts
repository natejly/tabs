import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { Markdown, mdRehype } from '../renderer/src/components/Markdown'
import { normalizeMathBlocks } from '../renderer/src/lib/mathBlocks'
import { repairStreamingMarkdown } from '../renderer/src/lib/streamRepair'

// MermaidBlock reads the theme from the document while rendering
;(globalThis as { document?: unknown }).document ??= { documentElement: { dataset: {} } }

const KATEX = [rehypeKatex, { trust: false, strict: 'ignore', throwOnError: false }] as never
// the real pipeline, minus the lazy loading: what MdBlock hands ReactMarkdown
const pipe = (text: string, startLine = 1) => {
  const src = normalizeMathBlocks(text)
  return renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, remarkMath], rehypePlugins: mdRehype(/<[a-z!/?]/i.test(src), KATEX, startLine) }, src))
}
const md = (text: string, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Markdown, { text, ...props }))
const plain = (h: string) => h.replace(/<[^>]+>/g, '')

test('no [object Object] and no node= attribute reach the DOM', () => {
  const h = md('```js\nlet a = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\ntext')
  assert.ok(h.includes('codeblock'))
  assert.ok(!h.includes('[object Object]'), h)
  assert.ok(!/\bnode=/.test(h), h)
})

test('prices are text and exactly one real formula is produced', () => {
  const h = pipe('It costs $5 and $10 per seat, and $x^2$ is a formula.')
  assert.ok(h.includes('$5 and $10'), h)
  assert.equal((h.match(/class="katex"/g) ?? []).length, 1)
})

test('display and bracket delimiters render as maths with no raw delimiters left', () => {
  assert.ok(pipe('$$E=mc^2$$').includes('katex-display'))
  const inl = pipe('so \\( x \\) holds')
  assert.ok(inl.includes('class="katex"') && !plain(inl).includes('\\(') && !/\$/.test(plain(inl).replace(/annotation/g, '')) , inl)
  assert.ok(pipe('\\[ y^2 \\]').includes('katex-display'))
  const li = pipe('- item\n  \\[ z^2 \\]')
  assert.match(li, /<li[^>]*>[\s\S]*katex-display[\s\S]*<\/li>/)
  assert.ok(pipe('``$x``').includes('<code>$x</code>'))
})

test('a fence renders as plain text in the pipeline (highlighting is lazy, in CodeBlock); mermaid and unknown languages do not throw', () => {
  assert.ok(!pipe('```js\nconst a = 1\n```').includes('hljs'))
  const h = md('```js\nconst a = 1\n```')
  assert.ok(h.includes('language-js') && !h.includes('hljs'), h)
  assert.ok(plain(h).includes('const a = 1') && !h.includes('[object Object]'), h) // Copy/Save use the flattened text
  assert.doesNotThrow(() => md('```mermaid\ngraph TD\nA-->B\n```'))
  assert.doesNotThrow(() => md('```nosuchlang\nx y z\n```'))
  assert.doesNotThrow(() => pipe('```mermaid\ngraph TD\n```\n\n```nosuchlang\nx\n```'))
  // a highlighted html fence still previews from its plain text
  const emb = md('<kbd>k</kbd>\n\n```html preview\n<b>x</b>\n```', { embeds: { agentId: 'a', ownerKind: 'agent', html: [] } })
  assert.ok(!emb.includes('[object Object]') && !emb.includes('language-html'), emb)
})

test('GFM: aligned cells, strikethrough, task boxes, autolinks, footnotes', () => {
  const h = pipe('| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n~~gone~~ <https://x.test> https://y.test\n\n- [x] done\n\nNote[^1]\n\n[^1]: The note.')
  assert.ok(h.includes('text-align:center'), h)
  assert.ok(h.includes('<del>gone</del>'), h)
  assert.ok(/<input[^>]*type="checkbox"/.test(h), h)
  assert.ok(h.includes('href="https://x.test"') && h.includes('href="https://y.test"'), h)
  assert.ok(h.includes('class="footnotes"') || h.includes('data-footnotes'), h)
})

test('script is stripped with maths and a fence; meeting links survive', () => {
  const h = pipe('<script>alert(1)</script>\n\n$x^2$ and $5 and $10\n\n```js\nlet a = 1\n```')
  assert.ok(!/<script/i.test(h) && !h.includes('alert(1)') , h)
  assert.ok(h.includes('class="katex"') && h.includes('language-js'), h)
  assert.ok(md('[m](meeting:abc?t=5)').includes('href="meeting:abc?t=5"'))
})

test('data-line is absolute when a block start line is passed', () => {
  const h = pipe('a\n\nb', 5)
  assert.ok(h.includes('data-line="5"') && h.includes('data-line="7"'), h)
  assert.ok(pipe('a').includes('data-line="1"'))
})

test('Markdown renders blocks whole when raw html is on, and split otherwise, with the same text', () => {
  const doc = '# T\n\npara one\n\n```js\nlet a = 1\n```\n\nlast'
  const h = md(doc)
  for (const t of ['T', 'para one', 'last']) assert.ok(plain(h).includes(t), t)
  assert.equal((h.match(/class="md"/g) ?? []).length, 1, 'blocks add no wrapper')
  assert.ok(h.indexOf('<h1') < h.indexOf('codeblock') && h.indexOf('codeblock') < h.indexOf('>last<'))
})

test('root classes: caret only while streaming and wanted', () => {
  assert.match(md('hi', { streaming: true }), /class="md streaming caret"/)
  assert.match(md('hi', { streaming: true, caret: false }), /class="md streaming"/)
  assert.match(md('hi'), /class="md"/)
})

test('streaming half-written markdown renders without stray markers', () => {
  for (const s of ['**bo', '$$\n\\frac{a', 'text\n\n```js\nlet a =', '| a | b |\n|---|', '- [ ']) {
    assert.doesNotThrow(() => md(s, { streaming: true }), s)
    const h = pipe(repairStreamingMarkdown(s))
    assert.ok(!plain(h).includes('**') , `${s} -> ${h}`)
  }
  const bold = md('**bo', { streaming: true })
  assert.ok(bold.includes('<strong>bo</strong>') && !plain(bold).includes('**'), bold)
  assert.ok(!plain(pipe(repairStreamingMarkdown('$$\n\\frac{a'))).includes('$$'))
  assert.ok(md('x\n\n```js\nlet a =', { streaming: true }).includes('codeblock'))
})

test('a ```math fence renders as display maths, not a code block', () => {
  const h = pipe('```math\nx^2\n```')
  assert.ok(h.includes('katex-display') && !h.includes('language-math'), h)
})
