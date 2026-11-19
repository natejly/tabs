import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NATURAL_WPM } from '@boathouse/protocol'
import { paceChunks } from '../renderer/src/lib/talk/pace'

test('prefetched chunks have no gap and stay at a conversational rate', () => {
  const chunks = [{ at: 40, words: 4 }, { at: 120, words: 12 }]
  const paced = paceChunks(chunks, { wpm: NATURAL_WPM, synthMs: 140, prefetch: true })
  assert.equal(paced.gapMs, 0)
  assert.ok(paced.wpm >= 150 && paced.wpm <= 170)
  assert.ok(paced.firstTokenToAudio < 500)
  const gappy = paceChunks(chunks, { wpm: 200, synthMs: 140, prefetch: false })
  assert.ok(gappy.gapMs > 0)
})
