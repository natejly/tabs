import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CANVAS_CSP as MAIN_CSP, HEIGHT_SCRIPT as MAIN_H } from '../main/canvas'
import { parseExport } from '../main/exportdoc'
import { CANVAS_CSP, HEIGHT_SCRIPT } from '../renderer/src/lib/canvasUrl'
import { parseCanvasMsg } from '../renderer/src/lib/canvasState'
import { embedNames, isEmbedSrc, isHtmlPreview, prepEmbeds, resolveEmbed, type EmbedRef } from '../renderer/src/lib/embeds'
import { exportStem, standaloneHtml } from '../renderer/src/lib/exportDoc'

test('renderer copies of the canvas CSP and height script match main', () => {
  assert.equal(CANVAS_CSP, MAIN_CSP)
  assert.equal(HEIGHT_SCRIPT, MAIN_H)
})

test('prepEmbeds turns html wiki embeds into images and leaves code alone', () => {
  assert.equal(prepEmbeds('a ![[route.html]] b'), 'a ![route.html](<route.html>) b')
  assert.equal(prepEmbeds('![[My Map.htm|label]]'), '![My Map.htm](<My Map.htm>)')
  assert.equal(prepEmbeds('![[photo.png]]'), '![[photo.png]]')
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
  const h = standaloneHtml('A <b> & "c"', '<p>hi</p>', 'p{}</style><script>x</script>', 'data-theme="dark"')
  assert.ok(h.startsWith('<!doctype html><html data-theme="dark">'))
  assert.ok(h.includes('<title>A &lt;b&gt; &amp; &quot;c&quot;</title>') && h.includes('<main><p>hi</p></main>'))
  assert.ok(!h.includes('</style><script>'))
})

test('parseExport validates the IPC arguments', () => {
  assert.deepEqual(parseExport('../../etc/pass:wd', 'pdf', '<p>'), { file: 'pass_wd.pdf', ext: 'pdf', label: 'PDF', payload: '<p>' })
  assert.equal(parseExport('', 'md', '# x').file, 'document.md')
  for (const bad of [['a', 'exe', 'x'], ['a', 'toString', 'x'], [1, 'md', 'x'], ['a', 'md', 5], ['a', undefined, 'x']]) assert.throws(() => parseExport(...(bad as [unknown, unknown, unknown])), /Bad export/)
})
