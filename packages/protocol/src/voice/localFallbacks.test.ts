import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localFallbacks } from './localFallbacks.js'

const feats = (i: Parameters<typeof localFallbacks>[0]) => localFallbacks(i).map((f) => f.feature)

test('no keys: voice, dictation and search are all local fallbacks', () => {
  assert.deepEqual(feats({ openaiKey: false }), ['voice', 'dictation', 'search'])
})
test('an OpenAI key removes voice, dictation and search notes', () => {
  assert.deepEqual(feats({ openaiKey: true }), [])
})
test('search note needs the local engine and no cloud embedding key', () => {
  assert.deepEqual(feats({ openaiKey: false, retrieval: 'keyword' }), ['voice', 'dictation'])
  assert.deepEqual(feats({ openaiKey: false, retrieval: 'openai' }), ['voice', 'dictation'])
  assert.deepEqual(feats({ openaiKey: false, fireworksKey: true }), ['voice', 'dictation'])
})
