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
  assert.deepEqual(feats({ openaiKey: false, fireworksKey: true }), ['voice', 'dictation'])
})
test('a cloud engine whose key is missing falls back to local search', () => {
  assert.deepEqual(feats({ openaiKey: false, retrieval: 'openai' }), ['voice', 'dictation', 'search'])
  assert.deepEqual(feats({ openaiKey: true, retrieval: 'fireworks' }), ['search'])
  assert.deepEqual(feats({ openaiKey: true, fireworksKey: true, retrieval: 'fireworks' }), [])
})
const all = { speech: true, quickModel: 'decisions:luna', backgroundModel: 'anthropic:claude-haiku-5-5', localRuntime: true, quickLocal: true }
test('no keys: quick checks, background and read-aloud join the list', () => {
  assert.deepEqual(feats({ openaiKey: false, ...all }), ['voice', 'dictation', 'search', 'quick-checks', 'background', 'speech'])
})
test('a ChatGPT plan covers quick checks but not audio, embeddings or Anthropic background', () => {
  assert.deepEqual(feats({ openaiKey: false, chatgptPlan: true, ...all }), ['voice', 'dictation', 'search', 'background', 'speech'])
  assert.deepEqual(feats({ openaiKey: false, chatgptPlan: true, ...all, backgroundModel: 'openai:gpt-6-luna' }), ['voice', 'dictation', 'search', 'speech'])
})
test('an OpenAI key and an Anthropic key clear everything', () => {
  assert.deepEqual(feats({ openaiKey: true, anthropicKey: true, ...all }), [])
})
test('quick checks say off unless the local quick model is ready', () => {
  const note = (quickLocal?: boolean) => localFallbacks({ openaiKey: false, quickModel: 'openai:gpt-6-luna', ...(quickLocal ? { quickLocal } : {}) }).find((x) => x.feature === 'quick-checks')!.note
  assert.match(note(), /quick checks are off\. Pick a local model under Quick checks to download one \(about 2 GB\)\./)
  assert.match(note(true), /run on a small local model/)
})
test('background jobs say they will not run unless a local runtime is running', () => {
  const note = (localRuntime?: boolean) => localFallbacks({ openaiKey: true, backgroundModel: 'anthropic:claude-haiku-5-5', ...(localRuntime ? { localRuntime } : {}) }).find((x) => x.feature === 'background')!.note
  assert.match(note(), /will not run until you add a key or start a local model runtime/)
  assert.match(note(true), /run on a local model/)
})
