import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CANVAS_CSP as MAIN_CSP, HEIGHT_SCRIPT as MAIN_H } from '../main/canvas'
import { parseExport } from '../main/exportdoc'
import { CANVAS_CSP, HEIGHT_SCRIPT } from '../renderer/src/lib/canvasUrl'
import { parseCanvasMsg } from '../renderer/src/lib/canvasState'
import { embedNames, isEmbedSrc, isHtmlPreview, prepEmbeds, resolveEmbed, type EmbedRef } from '../renderer/src/lib/embeds'
import { pdfPageSize } from '../main/exportdoc'
import { EXPORT_CSS, PRINT_CSS, exportStem, inlineCssUrls, isAppUrl, standaloneHtml } from '../renderer/src/lib/exportDoc'

test('renderer copies of the canvas CSP and height script match main', () => {
  assert.equal(CANVAS_CSP, MAIN_CSP)
  assert.equal(HEIGHT_SCRIPT, MAIN_H)
})

test('prepEmbeds turns html wiki embeds into images and leaves code alone', () => {
  assert.equal(prepEmbeds('a ![[route.html]] b'), 'a ![route.html](<route.html>) b')
  assert.equal(prepEmbeds('![[My Map.htm|label]]'), '![My Map.htm](<My Map.htm>)')
  assert.equal(prepEmbeds('![[notes.md]]'), '![[notes.md]]')
  const fenced = '```md\n![[route.html]]\n```\n~~~\n![[x.html]]\n~~~\nafter ![[y.html]]'
  assert.equal(prepEmbeds(fenced), '```md\n![[route.html]]\n```\n~~~\n![[x.html]]\n~~~\nafter ![y.html](<y.html>)')
  assert.equal(prepEmbeds('use `![[a.html]]` here'), 'use `![[a.html]]` here')
  assert.equal(prepEmbeds('no embeds'), 'no embeds')
})

test('embed names and sources', () => {
  assert.deepEqual(embedNames('![[a.html]] ![x](<b c.html>) ![p](pic.png) ![w](https://x.com/y.html) ![[a.html]]'), ['a.html', 'b c.html'])
  assert.ok(isEmbedSrc('canvas.html') && !isEmbedSrc('https://x.com/a.html') && !isEmbedSrc('a.png'))
})

test('resolveEmbed matches path, name, and canvas title case-insensitively', () => {
  const items: EmbedRef[] = [
    { id: 'f1', type: 'file', name: 'Route.html', path: 'maps/Route.html', version: 2 },
    { id: 'f2', type: 'file', name: 'top.html', version: 1 },
    { id: 'c1', type: 'canvas', name: 'Budget', version: 3 },
  ]
  assert.equal(resolveEmbed('MAPS/route.html', items)?.id, 'f1')
  assert.equal(resolveEmbed('route.html', items)?.id, 'f1')
  assert.equal(resolveEmbed('./top.html', items)?.id, 'f2')
  assert.equal(resolveEmbed('budget.html', items)?.id, 'c1')
  assert.equal(resolveEmbed('missing.html', items), null)
})

test('only ```html preview is a live preview', () => {
  assert.ok(isHtmlPreview('html', 'preview') && isHtmlPreview('html', 'x preview'))
  assert.ok(!isHtmlPreview('html', undefined) && !isHtmlPreview('js', 'preview') && !isHtmlPreview('html', 'previews'))
})

test('parseCanvasMsg accepts and clamps heights, keeps other messages', () => {
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-height', h: 240 }), { t: 'canvas-height', h: 240 })
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-height', h: 1e9 }), { t: 'canvas-height', h: 10000 })
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-height', h: -5 }), { t: 'canvas-height', h: 0 })
  for (const h of [NaN, Infinity, '9', undefined]) assert.equal(parseCanvasMsg({ t: 'canvas-height', h }), null)
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-ready' }), { t: 'canvas-ready' })
})

test('exportStem and standaloneHtml', () => {
  assert.equal(exportStem('notes/plan.md'), 'plan')
  assert.equal(exportStem('a:b?.markdown'), 'a_b_')
  assert.equal(exportStem('  '), 'document')
  const h = standaloneHtml('A <b> & "c"', '<p>hi</p>', 'p{}</style><script>x</script>')
  assert.ok(h.startsWith('<!doctype html><html data-theme="light">'))
  assert.ok(h.includes('<title>A &lt;b&gt; &amp; &quot;c&quot;</title>') && h.includes('<main><p>hi</p></main>'))
  assert.ok(!h.includes('</style><script>'))
})

test('parseExport validates the IPC arguments', () => {
  assert.deepEqual(parseExport('../../etc/pass:wd', 'pdf', '<p>'), { file: 'pass_wd.pdf', ext: 'pdf', label: 'PDF', payload: '<p>' })
  assert.equal(parseExport('', 'md', '# x').file, 'document.md')
  for (const bad of [['a', 'exe', 'x'], ['a', 'toString', 'x'], [1, 'md', 'x'], ['a', 'md', 5], ['a', undefined, 'x']]) assert.throws(() => parseExport(...(bad as [unknown, unknown, unknown])), /Bad export/)
})

test('parseExport hides secrets but keeps user paths', () => {
  const key = 'sk-ant-api03-' + 'a'.repeat(30)
  for (const f of ['md', 'html']) {
    const p = parseExport('d', f, `key ${key} in /Users/alice/notes.md`).payload
    assert.ok(!p.includes(key) && p.includes('/Users/alice/notes.md'))
  }
})

test('standaloneHtml appends the export overrides after the app css', () => {
  const app = 'html, body, #root { height: 100%; overflow: hidden; }'
  const h = standaloneHtml('t', '<p>x</p>', app)
  assert.ok(h.startsWith('<!doctype html>') && h.includes(app) && h.includes(EXPORT_CSS))
  assert.ok(h.indexOf(EXPORT_CSS) > h.indexOf(app))
  assert.ok(EXPORT_CSS.includes('height:auto!important') && EXPORT_CSS.includes('overflow:visible') && EXPORT_CSS.includes('@media print') && EXPORT_CSS.includes('break-inside:avoid'))
})

test('standaloneHtml strips app urls but keeps data, external and srcdoc', () => {
  const body = '<img src="boathouse://x/y.png"><img src="canvas://f/1/2"><a href="http://localhost:4000/api/files/1">t</a><img src="relative.png"><img src="data:image/png;base64,AA"><a href="https://example.com">e</a><iframe srcdoc="&lt;p&gt;x&lt;/p&gt;"></iframe>'
  const h = standaloneHtml('t', body, '')
  for (const bad of ['boathouse:', 'canvas:', 'localhost', 'relative.png']) assert.ok(!h.includes(bad), bad)
  assert.ok(h.includes('data:image/png;base64,AA') && h.includes('href="https://example.com"') && h.includes('srcdoc="&lt;p&gt;x&lt;/p&gt;"') && h.includes('>t</a>'))
})

test('isAppUrl', () => {
  for (const u of ['boathouse://a', 'canvas://f/1', 'blob:x', 'file:///a', 'app://a', 'devtools://a', 'chrome-extension://a', 'http://localhost:4000/x', 'https://127.0.0.1/x', 'http://[::1]/x', 'http://0.0.0.0/', 'a.png', './a.png', '/api/f']) assert.ok(isAppUrl(u), u)
  for (const u of ['data:image/png;base64,AA', 'https://example.com/a', 'http://example.com', 'mailto:a@b.c', 'tel:123', '#top', '']) assert.ok(!isAppUrl(u), u)
})

test('inlineCssUrls resolves against the sheet base, dedupes, and drops unloadable app urls', async () => {
  const seen: string[] = []
  const load = async (u: string) => { seen.push(u); return u.endsWith('K.woff2') ? 'data:font/woff2;base64,QQ' : null }
  const css = '@font-face{src:url(fonts/K.woff2) format("woff2"),url("fonts/K.woff2")}a{background:url(data:image/png;base64,AA)}b{background:url(missing.png)}c{background:url(https://example.com/x.png)}'
  const out = await inlineCssUrls(css, 'file:///app/assets/katex.css', load)
  assert.deepEqual(seen.filter((u) => u.endsWith('K.woff2')), ['file:///app/assets/fonts/K.woff2'])
  assert.ok(out.includes('url("data:font/woff2;base64,QQ") format("woff2")') && out.includes('url(data:image/png;base64,AA)'))
  assert.ok(out.includes('b{background:none}') && out.includes('url(https://example.com/x.png)'))
})

test('resolveEmbed: owner library beats shared crew beats other bots, whatever the rule', () => {
  const items: EmbedRef[] = [
    { id: 'o', type: 'canvas', name: 'Plan', version: 1 },
    { id: 'x', type: 'file', name: 'plan.html', path: 'plan.html', version: 1, tier: 2, agentId: 'b2' },
    { id: 's', type: 'file', name: 'shared.html', path: '@crew/docs/shared.html', version: 1, tier: 1 },
    { id: 'y', type: 'file', name: 'other.html', path: 'other.html', version: 4, tier: 2, agentId: 'b2' },
  ]
  assert.equal(resolveEmbed('plan.html', items)?.id, 'o')
  assert.equal(resolveEmbed('@crew/docs/shared.html', items)?.id, 's')
  assert.equal(resolveEmbed('other.html', items)?.agentId, 'b2')
  assert.equal(resolveEmbed('@crew/x.html', [{ id: 'z', type: 'file', name: 'x.html', path: '@crew/x.html', version: 1, tier: 1 }])?.id, 'z')
})

test('parseCanvasMsg scroll messages are validated and clamped', () => {
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-scroll', y: 120 }), { t: 'canvas-scroll', y: 120 })
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-scroll-to', y: -5 }), { t: 'canvas-scroll-to', y: 0 })
  assert.equal(parseCanvasMsg({ t: 'canvas-scroll', y: 'x' }), null)
  assert.equal(parseCanvasMsg({ t: 'canvas-scroll-to', y: NaN }), null)
})

test('the export page is a fixed light print style, independent of the app theme', () => {
  // the app css as copied from a dark session: dark tokens, light-on-dark table fills
  const dark = ':root{--bg:#171717;--text:#ececec}.md th{background:var(--surface)}'
  const h = standaloneHtml('t', '<h1>H</h1><p>p</p><table><tr><th>a</th></tr></table><pre>c</pre><span class="katex">x</span>', dark)
  assert.ok(h.includes('<html data-theme="light">') && !h.includes('data-theme="dark"'))
  const print = h.slice(h.indexOf(PRINT_CSS) - 1)
  assert.ok(print.includes('color-scheme:light') && print.includes('print-color-adjust:exact'))
  assert.ok(print.includes('body{background:#fff!important;color:#1a1a22!important}'))
  assert.ok(print.includes('main th{background:#edebe6') && print.includes('main pre,main .codeblock'))
  assert.ok(print.includes('.katex *{color:#1a1a22'))
  assert.ok(!PRINT_CSS.includes('var(--'), 'the print style must not read app tokens')
  assert.ok(h.indexOf(PRINT_CSS) > h.indexOf(dark))
})

test('the PDF is US Letter for US, Canada and Mexico locales and A4 elsewhere; print type is a system stack at 11pt', () => {
  const size = (l: string) => pdfPageSize(l)
  assert.deepEqual(['en-US', 'es-US', 'en-CA', 'es-MX', 'en-GB', 'de', 'fr-FR', ''].map(size), ['Letter', 'Letter', 'Letter', 'Letter', 'A4', 'A4', 'A4', 'A4'])
  assert.ok(EXPORT_CSS.includes('@page{margin:.75in}'))
  assert.ok(EXPORT_CSS.includes('font-size:11pt;line-height:1.45') && EXPORT_CSS.includes('"Helvetica Neue"'), 'system fonts, not the Inter webfont (Type 3 in a PDF)')
  assert.ok(!/@media print\{[^}]*Inter/.test(EXPORT_CSS))
  assert.ok(EXPORT_CSS.includes('.katex-display{break-inside:avoid') && EXPORT_CSS.includes('break-after:avoid'))
})
