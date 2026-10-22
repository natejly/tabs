import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { assignSpeakers, clearSpeakers, cosineDist, sliceWav, voiceprint } from './diarize.js'
import { speakers } from './store.js'

/** Harmonic tone with a decaying spectrum, so different pitches have different spectral shapes. */
const tone = (f0: number, tilt: number, sec = 1, phase = 0) => Float32Array.from({ length: 16000 * sec }, (_, i) => {
  let x = 0
  for (let h = 1; h * f0 < 8000 && h < 40; h++) x += Math.sin(2 * Math.PI * h * f0 * (i + phase) / 16000) / h ** tilt
  return 0.1 * x
})

test('voiceprint: same voice close, different voices far', () => {
  const a = voiceprint(tone(150, 1), 16000), a2 = voiceprint(tone(150, 1, 1, 777), 16000), b = voiceprint(tone(400, 2), 16000)
  assert.equal(a.length, 48)
  assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-9)
  assert.ok(cosineDist(a, a2) < 0.05, `same ${cosineDist(a, a2)}`)
  assert.ok(cosineDist(a, b) > 0.5, `diff ${cosineDist(a, b)}`)
})

test('assignSpeakers: near prints share an id, far ones get a new one, stored voices are matched in a later meeting', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = voiceprint(tone(150, 1), 16000), a2 = voiceprint(tone(150, 1, 1, 321), 16000), b = voiceprint(tone(400, 2), 16000)
    const [x, x2, y] = assignSpeakers(ctx, 'm1', [a, a2, b])
    assert.equal(x, x2)
    assert.notEqual(x, y)
    assert.deepEqual(speakers(ctx).list().map((s) => s.name), ['Speaker 1', 'Speaker 2'])
    assert.deepEqual(assignSpeakers(ctx, 'm1', [null, a]), [y, x]) // null = too short, takes the previous speaker
    assert.equal(speakers(ctx).get(x!)!.meetings, 1)
    clearSpeakers('m1')
    assert.deepEqual(assignSpeakers(ctx, 'm2', [a2]), [x])
    assert.equal(speakers(ctx).get(x!)!.meetings, 2)
    assert.equal(speakers(ctx).list().length, 2)
    clearSpeakers('m2')
  } finally { cleanup() }
})

test('sliceWav: honours the header sample rate and data offset, clamps past the end', () => {
  const pcm = Buffer.alloc(16000 * 2)
  for (let i = 0; i < 16000; i++) pcm.writeInt16LE(i % 30000, i * 2)
  const hdr = Buffer.alloc(44)
  hdr.write('RIFF', 0); hdr.write('WAVE', 8); hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt32LE(16000, 24); hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40)
  const wav = Buffer.concat([hdr, pcm])
  const s = sliceWav(wav, 500, 600)
  assert.equal(s.length, 1600)
  assert.equal(s[0], 8000)
  assert.equal(sliceWav(wav, 900, 5000).length, 1600)
  assert.equal(sliceWav(Buffer.concat([Buffer.alloc(44), pcm]), 0, 1)[1], 1) // junk header: 16 kHz, offset 44
})
