import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWavReader, tinyWav } from '../renderer/src/lib/wavStream'

test('a 24 kHz wav is not played at 16 kHz', () => {
  const r = createWavReader()
  r.push(tinyWav(4, 24000))
  assert.equal(r.rate(), 24000)
  const slow = createWavReader()
  slow.push(tinyWav(4, 16000))
  assert.equal(slow.rate(), 16000)
})

test('wav reader plays samples as soon as the header and first frames arrive', () => {
  const wav = tinyWav(8, 16000)
  wav[44] = 0
  wav[45] = 0x10
  const r = createWavReader()
  assert.equal(r.push(wav.slice(0, 20)), null)
  const pcm = r.push(wav.slice(20))
  assert.equal(r.rate(), 16000)
  assert.ok(pcm)
  assert.equal(pcm!.length, 8)
  assert.equal(pcm![0], 0x1000)
  assert.equal(r.push(new Uint8Array([1])), null)
  const more = r.push(new Uint8Array([2]))
  assert.equal(more!.length, 1)
})
