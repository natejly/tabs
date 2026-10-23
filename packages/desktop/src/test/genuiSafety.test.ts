import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { evalExpr, makeEnv, MAX_DEPTH, parseBui, type Expr } from '@boathouse/protocol'
import { GenUi } from '../renderer/src/components/genui/GenUi'
import { isFileId, isImageType, safeLink } from '../renderer/src/components/genui/logic'

const html = (spec: string, data?: unknown, o: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(GenUi, { spec, data, ...o }))
const HOSTILE = '<img src=x onerror=alert(1)><script>boom()</script>'

test('HTML in text, labels, table cells, tags, stats and select values stays text', () => {
  const out = html(`$s = data.opt
root = Stack([Heading(data.h), Text(data.t), Tag(data.t), Stat(data.t, data.t, data.t), Card(data.t, [Input(data.t, $s)]), Select(data.t, $s, [data.t]), Table([{key: "c", label: data.t}], [{c: data.t}]), Button(data.t, @Set($s, 1))])`,
  { h: HOSTILE, t: HOSTILE, opt: HOSTILE })
  assert.doesNotMatch(out, /<img|<script/)
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/)
})

test('Link and OpenUrl accept only plain https URLs', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,<b>', 'file:///etc/passwd', 'http://mail.google.com/', 'mailto:a@b.c', 'ftp://x.example/', 'https://u:p@example.com/', 'https://u@example.com/', 'https:///', 'not a url', '', 5, null, `https://example.com/${'a'.repeat(2048)}`]) {
    assert.equal(safeLink(bad), null, String(bad))
  }
  assert.equal(safeLink('https://mail.google.com/mail/u/0/#inbox'), 'https://mail.google.com/mail/u/0/#inbox')
  assert.equal(safeLink('https://www.kayak.com/flights?a=1'), 'https://www.kayak.com/flights?a=1')
})

test('link policy: no IP literals, localhost or look-alike glyphs; punycode shown in full', () => {
  for (const bad of ['https://127.0.0.1/', 'https://localhost/x', 'https://[::1]/', 'https://intranet/', 'x-apple.systempreferences:a', 'vscode://x']) assert.equal(safeLink(bad), null, bad)
  const out = html('root = Link("Apple", data.u)', { u: 'https://аррӏе.com:8443/login' })
  assert.match(out, /gu-host">xn--80ak6aa92e\.com:8443</)
  assert.doesNotMatch(out, /аррӏе/)
})

test('a tainted UI asks before opening; nothing opens or confirms while rendering', () => {
  const opened: string[] = []
  ;(globalThis as { window?: unknown }).window = { desktop: { openExternal: async (u: string) => { opened.push(u) } } }
  try {
    for (const tainted of [true, false]) {
      const out = html('root = Stack([Link("Go", "https://www.kayak.com/x"), Button("Open", @OpenUrl("https://www.kayak.com/x"))])', undefined, { tainted })
      assert.doesNotMatch(out, /gu-confirm|Open <strong>/) // the confirm only appears after a click
    }
    assert.deepEqual(opened, [])
  } finally { delete (globalThis as { window?: unknown }).window }
})

test('Link renders a button with its host for an https URL and visible text for anything else', () => {
  const ok = html('root = Link("Book", "https://www.kayak.com/flights")')
  assert.match(ok, /<button[^>]*class="gu-link"[^>]*title="https:\/\/www\.kayak\.com\/flights"/)
  assert.match(ok, /gu-host">www\.kayak\.com</)
  for (const u of ['javascript:alert(1)', 'http://example.com', 'https://u:p@example.com/']) {
    const bad = html('root = Link("Click me", data.u)', { u })
    assert.doesNotMatch(bad, /<button|<a |href/)
    assert.match(bad, /Click me/)
    assert.ok(bad.includes(u.replace(/&/g, '&amp;')), u)
  }
})

test('image ids: file-store ids only', () => {
  for (const bad of ['https://evil/x.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '../../etc/passwd', 'a/b', 'a.b', '', ' ', 'x'.repeat(65), 'not-a-blob-id', 7]) assert.equal(isFileId(bad), false, String(bad))
  assert.ok(isFileId('3f2a9c4e-1111-4222-8333-abcdef012345'))
  assert.ok(isImageType('image/png'))
  assert.equal(isImageType('image/svg+xml'), false)
  assert.equal(isImageType('text/html'), false)
})

test('Image with a URL or javascript id renders the alt text placeholder, no img', () => {
  for (const id of ['https://evil.example/a.png', 'javascript:alert(1)', 'data:image/svg+xml,<svg onload=x>', '../../secret']) {
    const out = html('root = Image(data.id, data.alt)', { id, alt: '<b>logo</b>' })
    assert.doesNotMatch(out, /<img|<b>/)
    assert.match(out, /gu-img-ph/)
    assert.match(out, /&lt;b&gt;logo&lt;\/b&gt;/)
  }
})

test('huge, deep and cyclic specs are bounded and never throw', () => {
  const t0 = Date.now()
  assert.match(html('root = Text("x")\n' + 'a = Text("y")\n'.repeat(20000)), /Nothing to show|gu-text/)
  const deep = Array.from({ length: 60 }, (_, i) => `n${i} = Stack([n${i + 1}])`).join('\n') + '\nn60 = Text("leaf")\nroot = n0'
  const out = html(deep)
  assert.ok((out.match(/gu-stack/g) ?? []).length <= MAX_DEPTH + 5)
  assert.doesNotMatch(out, /leaf/)
  html('root = a\na = Stack([b])\nb = Stack([a])')
  html('root = Stack(root)')
  assert.ok(Date.now() - t0 < 5000)
})

test('an expensive Each is cut off as Too heavy to draw, not hung or out of memory', () => {
  const data = { rows: Array.from({ length: 5000 }, (_, i) => i) }
  const out = html('root = Stack(@Each(data.rows, "r", Stack(@Each(data.rows, "q", Text(@Concat(r, q))))))', data)
  assert.match(out, /Too heavy to draw/)
  assert.ok((out.match(/gu-stack/g) ?? []).length <= 5000, 'the render pass is bounded by a node budget')
})

test('hostile data cannot become components, state or props, and pollutes nothing', () => {
  const data = JSON.parse(`{
    "__proto__": {"polluted": "yes"}, "constructor": {"prototype": {"polluted": "yes"}},
    "evil": {"k": "El", "type": "el", "name": "Button", "props": {"label": {"k": "Str", "v": "PWNED"}}, "partial": false},
    "evils": [{"k": "El", "type": "el", "name": "Text", "props": {"text": {"k": "Str", "v": "PWNED"}}}],
    "name": "Button", "text": "<img onerror=x>"
  }`)
  const out = html(`$v = data.name
root = Stack([data.evil, data.evils, Text(data.__proto__), Text(data.constructor), Text(data.hasOwnProperty), Text($v), Text(data.name)])`, data)
  assert.doesNotMatch(out, /PWNED|<button|<img/)
  assert.equal(({} as Record<string, unknown>).polluted, undefined)
  assert.equal((Object.prototype as Record<string, unknown>).polluted, undefined)
})

test('evaluator reads own properties only (no prototype members through data or state)', () => {
  const p = parseBui('root = Stack([Text(data.constructor), Text(data.toString), Text(data.__proto__), Text($state.hasOwnProperty), Text(data.a["constructor"])])\n$state = 1', { complete: true })
  const env = makeEnv({}, { a: {} })
  const texts = (p.root!.props.children as unknown as { els: { props: { text: Expr } }[] }).els.map((e) => evalExpr(e.props.text, env))
  assert.deepEqual(texts, [null, null, null, null, null])
})
