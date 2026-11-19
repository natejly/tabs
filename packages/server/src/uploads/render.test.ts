import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { pdf } from './fixtures/make-fixtures.js'
import { renderPdfPage } from './render.js'

const mac = { skip: process.platform !== 'darwin' }
test('renderPdfPage: PNG with the long side at maxPx; out-of-range page names the page count', mac, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-render-'))
  try {
    const f = path.join(d, 'a b.pdf'), out = path.join(d, 'o.png')
    fs.writeFileSync(f, pdf(['one', 'two']))
    const r = await renderPdfPage(f, 2, out, 800)
    assert.equal(r.pages, 2)
    assert.ok(Math.abs(Math.max(r.width, r.height) - 800) <= 1) // PDFKit rounds the thumbnail by a pixel
    const b = fs.readFileSync(out)
    assert.deepEqual([...b.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    assert.equal(b.readUInt32BE(16), r.width)
    await assert.rejects(renderPdfPage(f, 3, out), /2 pages/)
    await assert.rejects(renderPdfPage(f, 0, out), /2 pages/)
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})
