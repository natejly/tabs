import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FileRefused, MAX_RAW, readRange, readRaw, streamRaw } from './worktreefiles.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rng-'))
const c = { root: dir }
  test('slices never split a multi-byte character and chain to the end', () => {
    fs.writeFileSync(path.join(dir, 'big.txt'), 'é'.repeat(50)) // 100 bytes
    let off = 0, text = ''
    for (let i = 0; i < 100 && off !== null; i++) {
      const r = readRange(c, 'big.txt', off, 7)
      assert.ok(!r.text.includes('\ufffd'))
      text += r.text
      off = r.next as number
      if (r.next === null) break
    }
    assert.equal(text, 'é'.repeat(50))
  })
  test('flags binary and serves media only by extension', () => {
    fs.writeFileSync(path.join(dir, 'a.bin'), Buffer.from([1, 0, 2]))
    fs.writeFileSync(path.join(dir, 'p.png'), Buffer.from([137, 80]))
    assert.equal(readRange(c, 'a.bin', 0).binary, true)
    assert.equal(readRaw(c, 'p.png').mime, 'image/png')
    assert.throws(() => readRaw(c, 'a.bin'), FileRefused)
  })
  test('a video or a download of any size is served whole, a piece at a time; the same files are refused', async () => {
    const size = MAX_RAW + 1
    for (const n of ['v.mp4', 'd.bin']) { fs.writeFileSync(path.join(dir, n), 'start'); fs.truncateSync(path.join(dir, n), size) }
    assert.throws(() => readRaw(c, 'v.mp4'), /Too large/) // whole in memory: still capped
    for (const [n, any] of [['v.mp4', false], ['d.bin', true]] as const) {
      const r = streamRaw(c, n, any)
      let got = 0, most = 0
      for await (const b of r.body as ReadableStream<Uint8Array>) { got += b.length; most = Math.max(most, b.length) }
      assert.deepEqual([r.size, got, most <= 1024 * 1024], [size, size, true], n)
      fs.rmSync(path.join(dir, n))
    }
    fs.writeFileSync(path.join(dir, '.env'), 'K=1')
    assert.throws(() => streamRaw(c, 'a.bin'), FileRefused)
    assert.throws(() => streamRaw(c, '.env', true), FileRefused)
  })

import { detectEncoding, readFile } from './worktreefiles.js'
test('legacy encodings are detected, decoded and made read-only', () => {
  assert.equal(detectEncoding(Buffer.from('héllo', 'utf8')), null)
  const gbk = Buffer.from([0xc4, 0xe3, 0xba, 0xc3]) // 你好
  assert.equal(detectEncoding(gbk), 'gbk')
  const koi = Buffer.from([0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4, 0x20, 0xcd, 0xc9, 0xd2, 0x21, 0xf0, 0xd2, 0xc9, 0xd7, 0xc5, 0xd4]) // Привет мир! (KOI8-R)
  assert.notEqual(detectEncoding(koi), null)
  fs.writeFileSync(path.join(dir, 'cn.txt'), gbk)
  const p = readFile(c, 'cn.txt')
  assert.equal(p.text, '你好'); assert.equal(p.encoding, 'gbk'); assert.equal(p.version, undefined); assert.equal(typeof p.mtimeMs, 'number')
})
