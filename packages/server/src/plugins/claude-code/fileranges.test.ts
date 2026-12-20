import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FileRefused, readRange, readRaw } from './worktreefiles.js'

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
