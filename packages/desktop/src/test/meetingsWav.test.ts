import assert from 'node:assert/strict'
import { test } from 'node:test'
import { downsample, encodeWav16k } from '../renderer/src/plugins/meetings/lib/wav'

test('48 kHz blocks become a 16 kHz mono s16 wav with a valid header', () => {
  const blocks = [new Float32Array(2400).fill(0.5), new Float32Array(2400).fill(-1)] // 100 ms at 48 kHz
  const w = encodeWav16k(blocks, 48000), v = new DataView(w.buffer)
  assert.equal(String.fromCharCode(...w.subarray(0, 4)), 'RIFF')
  assert.equal(String.fromCharCode(...w.subarray(8, 16)), 'WAVEfmt ')
  assert.equal(v.getUint32(24, true), 16000)
  assert.equal(v.getUint16(22, true), 1)
  assert.equal(v.getUint32(40, true), 1600 * 2) // 100 ms at 16 kHz
  assert.equal(w.length, 44 + 3200)
  assert.equal(v.getUint32(4, true), w.length - 8)
  assert.equal(v.getInt16(44, true), 16384)
  assert.equal(v.getInt16(w.length - 2, true), -32767)
  assert.equal(downsample(new Float32Array([1, 3, 5, 7, 9, 11]), 48000).length, 2)
})
