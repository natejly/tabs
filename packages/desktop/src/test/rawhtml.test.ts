import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import { Markdown, mdRehype } from '../renderer/src/components/Markdown'

// MermaidBlock reads the theme from the document while rendering
;(globalThis as { document?: unknown }).document ??= { documentElement: { dataset: {} } }

const md = (text: string, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Markdown, { text, ...props }))

test('allowed raw html survives', () => {
  const h = md('<details open><summary>More</summary>hidden</details>\n\nPress <kbd>Ctrl</kbd> H<sub>2</sub>O x<sup>2</sup> <mark>hi</mark>a<br>b\n\n<img src="https://x.test/a.png" alt="A" width="120" height="80">\n\n<div><span>in</span></div>')
  for (const s of ['<details open=""', '<summary>', '<kbd>Ctrl</kbd>', '<sub>2</sub>', '<sup>2</sup>', '<mark>hi</mark>', '<br/>', 'width="120"', 'height="80"', 'alt="A"', '<span>in</span>'])
    assert.ok(h.includes(s), `${s} in ${h}`)
})

const CORPUS = [
  '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<svg onload=alert(1)><circle/></svg>',
  '<iframe src="https://evil.test"></iframe>', '<style>body{display:none}</style>', '<div style="position:fixed;inset:0">cover</div>',
  '<form action="https://evil.test"><input name=a></form>', '<object data="x.swf"></object>', '<embed src="x.swf">',
  '<meta http-equiv="refresh" content="0;url=https://evil.test">', '<base href="https://evil.test/">', '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  '<IMG SRC=JaVaScRiPt:alert(1)>', '<a href="java&#x09;script:alert(1)">x</a>', '<a href="&#106;avascript:alert(1)">x</a>', '<p onclick="alert(1)" style="color:red">p</p>',
  '<details ontoggle="alert(1)" open>d</details>', '<img src="data:image/svg+xml,<svg onload=alert(1)>">', '<a href="vbscript:x">x</a>', '<link rel=stylesheet href=//evil.test/x.css>',
]
test('xss corpus is neutralized', () => {
  for (const x of CORPUS) {
    const h = md(`before\n\n${x}\n\nafter`)
    assert.ok(!/<(script|iframe|style|object|embed|form|input|meta|base|link|svg)\b/i.test(h), `tag in ${x} -> ${h}`)
    assert.ok(!/\son\w+\s*=/i.test(h), `handler in ${x} -> ${h}`)
    assert.ok(!/javascript:|vbscript:|data:text/i.test(h), `url in ${x} -> ${h}`)
    assert.ok(!/\sstyle\s*=/i.test(h), `style in ${x} -> ${h}`)
    assert.ok(h.includes('before') && h.includes('after'), x)
  }
})

test('html preview fence meta, language classes and code survive', () => {
  const doc = '<kbd>k</kbd>\n\n```html preview\n<b>x</b>\n```\n\n```mermaid\ngraph TD\n```\n\n```ts\nconst a = 1\n```'
  const h = md(doc, { embeds: { agentId: 'a', ownerKind: 'agent', html: [] } })
  assert.ok(h.includes('<kbd>k</kbd>'))
  assert.ok(!h.includes('language-html'), 'preview fence renders as HtmlPreview, not code')
  assert.ok(h.includes('codeblock-lang">ts<'), h)
  assert.ok(h.includes('codeblock mermaid'), h) // mermaid detected via language-mermaid
  // without embeds the fence stays code, still tagged html
  assert.ok(md('<kbd>k</kbd>\n\n```html preview\n<b>x</b>\n```').includes('codeblock-lang">html<'))
  // and the same on the no-raw path
  assert.ok(md('```html preview\nx\n```', { embeds: { agentId: 'a', ownerKind: 'agent', html: [] } }) !== md('```html\nx\n```', { embeds: { agentId: 'a', ownerKind: 'agent', html: [] } }))
})

test('footnote links and ids still match; task lists render', () => {
  const h = md('<kbd>k</kbd> Note[^1]\n\n[^1]: The note.\n\n- [x] done\n- [ ] todo')
  const href = /href="#([^"]+)"/.exec(h)![1]!
  assert.ok(h.includes(`id="${href}"`), `${href} in ${h}`)
  assert.ok(!h.includes('user-content-user-content'), h)
  assert.equal(md('Note[^1]\n\n[^1]: The note.').match(/id="(user-content-fn-1)"/)?.[1], href) // same on the no-html path
  assert.equal((h.match(/<input[^>]*type="checkbox"[^>]*disabled/g) ?? []).length, 2, h)
})

test('meeting and boathouse links, embed images and mentions', () => {
  const h = md('<kbd>k</kbd> [m](meeting:abc?t=5) [c](boathouse://connect/github) [x](https://x.test) [j](javascript:alert(1))\n\n![[pic.png|300]] ![a](pic.png) hi @Bo', { mentions: ['Bo'] })
  assert.ok(h.includes('href="meeting:abc?t=5"'), h)
  assert.ok(h.includes('href="boathouse://connect/github"'), h)
  assert.ok(h.includes('href="https://x.test"'), h)
  assert.ok(!h.includes('javascript:'), h)
  assert.ok(h.includes('class="mention"'), h)
  assert.ok(h.includes('pic.png'), h)
  assert.ok(h.includes('data-line="1"'), h)
})

test('math classes survive sanitize and katex output is not stripped', () => {
  const h = renderToStaticMarkup(createElement(ReactMarkdown, {
    remarkPlugins: [remarkGfm, remarkMath], rehypePlugins: mdRehype(true, [rehypeKatex, { trust: false, strict: 'ignore', throwOnError: false }] as never),
  }, '<kbd>k</kbd> inline $x^2$\n\n$$\ny=1\n$$'))
  assert.ok(h.includes('class="katex"'), h)
  assert.ok(h.includes('katex-display'), h)
})
