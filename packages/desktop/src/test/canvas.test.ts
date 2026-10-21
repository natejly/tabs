import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CANVAS_CSP, canvasUrl, parseCanvasUrl } from '../main/canvas'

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
