import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waveLevels, waveSource } from '../renderer/src/lib/talk/wave'

test('wave source: agent over user, else user, else idle', () => {
  assert.equal(waveSource(0, 0), 'idle')
  assert.equal(waveSource(0.01, 0), 'idle')
  assert.equal(waveSource(0.05, 0), 'user')
  assert.equal(waveSource(0, 0.05), 'agent')
  assert.equal(waveSource(0.5, 0.05), 'agent')
})

test('wave levels: mock override replaces only the fields it sets', () => {
  assert.deepEqual(waveLevels({ mic: 0.2, out: 0 }, null), { mic: 0.2, out: 0 })
  assert.deepEqual(waveLevels({ mic: 0.2, out: 0 }, { out: 0.4 }), { mic: 0.2, out: 0.4 })
  assert.deepEqual(waveLevels({ mic: 0.2, out: 0.3 }, { mic: 0, out: 0 }), { mic: 0, out: 0 })
})
