import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CANVAS_CSP, canvasUrl, fileUrl, isKitUrl, KIT_URL, parseCanvasUrl, parseFileUrl, TSX_CSP, tsxShell } from '../main/canvas'
import { parseCanvasMsg } from '../renderer/src/lib/canvasState'

test('parseCanvasUrl accepts only canvas://c/<id>/<version>', () => {
  assert.deepEqual(parseCanvasUrl('canvas://c/abc_1/3'), { id: 'abc_1', version: 3 })
  for (const bad of ['canvas://c/../x/1', 'canvas://c/abc/0', 'canvas://c/abc/1.5', 'canvas://x/abc/1', 'canvas://c/abc',
    'https://c/abc/1', `canvas://c/${'a'.repeat(65)}/1`, 'canvas://c/abc/1/', 'canvas://c/abc/1?x=1', 'canvas://c/abc/1#h']) {
    assert.equal(parseCanvasUrl(bad), null, bad)
  }
})

test('CANVAS_CSP locks egress', () => {
  assert.equal(CANVAS_CSP, "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com data:; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'")
  for (const d of ["connect-src 'none'", "frame-src 'none'", "form-action 'none'"]) assert.ok(CANVAS_CSP.includes(d), d)
  assert.ok(!CANVAS_CSP.includes("'self'"))
})

test('canvasUrl round-trips', () => {
  assert.deepEqual(parseCanvasUrl(canvasUrl('a-b_9', 12)), { id: 'a-b_9', version: 12 })
})

test('kit URL is one exact string; canvas ids can never address it', () => {
  assert.ok(isKitUrl(KIT_URL))
  for (const bad of ['canvas://kit/runtime.js/', 'canvas://kit/runtime.js?x=1', 'canvas://kit/../runtime.js', 'canvas://kit/other.js', 'CANVAS://kit/runtime.js', 'canvas://c/kit/1']) assert.ok(!isKitUrl(bad), bad)
  assert.equal(parseCanvasUrl(KIT_URL), null)
})

test('TSX_CSP has no remote origins and no network', () => {
  for (const d of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'"]) assert.ok(TSX_CSP.includes(d), d)
  assert.ok(!/https?:/.test(TSX_CSP) && !TSX_CSP.includes("'self'"))
})

test('tsxShell embeds the module as inert JSON and loads the kit', () => {
  const html = tsxShell('x = "</script><script>alert(1)</script>"')
  assert.equal(html.match(/<script/g)!.length, 2)
  assert.ok(html.endsWith(`<script src="${KIT_URL}"></script>`))
  const m = /<script id="cv-js" type="application\/json">(.*?)<\/script>/.exec(html)!
  assert.equal(JSON.parse(m[1]!), 'x = "</script><script>alert(1)</script>"')
})

test('parseCanvasMsg validates frame messages', () => {
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-ready' }), { t: 'canvas-ready' })
  assert.deepEqual(parseCanvasMsg({ t: 'canvas-set', key: 'k', value: [1] }), { t: 'canvas-set', key: 'k', value: [1] })
  for (const bad of [null, 'x', {}, { t: 'canvas-set' }, { t: 'canvas-set', key: '', value: 1 }, { t: 'canvas-set', key: 'a'.repeat(201), value: 1 }, { t: 'canvas-set', key: 5, value: 1 }, { t: 'nope' }]) assert.equal(parseCanvasMsg(bad), null)
})

test('file urls: canvas://f/<id>/<version> round-trips and is kept apart from canvases', () => {
  assert.deepEqual(parseFileUrl(fileUrl('a-b_9', 4)), { id: 'a-b_9', version: 4 })
  assert.equal(parseCanvasUrl(fileUrl('abc', 1)), null)
  assert.equal(parseFileUrl(canvasUrl('abc', 1)), null)
  for (const bad of ['canvas://f/../x/1', 'canvas://f/abc/0', 'canvas://f/abc', 'canvas://f/abc/1/', 'canvas://f/abc/1?x=1', 'canvas://f/abc/1#h', `canvas://f/${'a'.repeat(65)}/1`, 'canvas://f/a%2Fb/1']) assert.equal(parseFileUrl(bad), null, bad)
})

test('tsxShell inlines the kit and cannot be closed early by it', () => {
  const p = tsxShell('x', 'a</SCRIPT><b>')
  assert.ok(!p.includes('canvas://kit') && p.includes('<script>a<\\/script><b></script>'))
  assert.ok(tsxShell('x').includes(KIT_URL))
})
