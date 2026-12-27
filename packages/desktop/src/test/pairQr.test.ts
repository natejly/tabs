import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import jsQR from 'jsqr'
import type { JoinNode } from '@boathouse/protocol'
import { encodeJoin, parseJoin } from '../main/join'
import { parsePairLink } from '../main/remote'
import { pairLink } from '../renderer/src/plugins/devices/devices'
import { pairQr } from '../renderer/src/plugins/devices/qr'

// The codes the app draws, read back the way a phone's camera does: image in, link out.
const { PNG } = createRequire(createRequire(import.meta.url).resolve('qrcode'))('pngjs') as { PNG: { sync: { read(b: Buffer): { width: number; height: number; data: Buffer } } } }
const pixels = (src: string) => PNG.sync.read(Buffer.from(src.split(',')[1]!, 'base64'))
const read = (src: string) => { const p = pixels(src); return jsQR(new Uint8ClampedArray(p.data), p.width, p.height, { inversionAttempts: 'dontInvert' })?.data }
const nodes = (n: number): JoinNode[] => Array.from({ length: n }, (_, i) => ({ name: `Computer number ${i}`, url: `http://computer-${i}.tail1234.ts.net:4000`, code: String(10_000_000 + i) }))

test('the pair code decodes to the exact link, and the link to its address and code', async () => {
  for (const [url, code] of [['http://100.64.1.2:4000', '123456'], ['https://home.tail1234.ts.net', '12345678']] as const) {
    const text = read((await pairQr(pairLink(url, code))).src)
    assert.equal(text, pairLink(url, code))
    assert.deepEqual(parsePairLink(text!), { url, code })
  }
})

test('the join code decodes for one server and for many', async () => {
  const one = [{ name: 'Mac', url: 'http://100.64.1.2:4000', code: '12345678' }]
  assert.deepEqual(parseJoin(read((await pairQr(encodeJoin(one), 'L')).src)!), one)
  for (const n of [1, 2, 4, 6, 10, 16]) { // not 8: that is QR version 23, whose alignment table jsqr 1.4.0 has wrong (74 for 78), so it reads no version 23 code at all
    const link = encodeJoin(nodes(n))
    assert.equal(read((await pairQr(link, 'L')).src), link, `${n} servers`)
  }
})

test('dark on white with the four-module white border phones need, big enough to read, and it fits the dialog', async () => {
  for (const n of [1, 4, 8, 16]) {
    const { src, size } = await pairQr(encodeJoin(nodes(n)), 'L'), p = pixels(src)
    const at = (x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)]
    let first = 0
    while (at(first, first)[0] === 255) first++ // the corner of the top left finder
    let run = first
    while (at(run, first)[0] === 0) run++
    const module = (run - first) / 7 // a finder pattern is seven modules wide
    assert.deepEqual(at(0, 0), [255, 255, 255, 255], 'opaque white, so a dark dialog does not show through')
    assert.deepEqual(at(first, first), [0, 0, 0, 255])
    assert.equal(first / module, 4, `${n} servers: border`)
    assert.ok((size / p.width) * module >= 3, `${n} servers: ${(size / p.width) * module} px a module`)
    assert.ok(size <= 472, `${n} servers: ${size} px wide`)
  }
})
