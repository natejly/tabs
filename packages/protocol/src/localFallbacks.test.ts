import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localFallbacks } from './localFallbacks.js'

const feats = (i: Parameters<typeof localFallbacks>[0]) => localFallbacks(i).map((f) => f.feature)

test('no keys: search is a local fallback', () => {
  assert.deepEqual(feats({ openaiKey: false }), ['search'])
})
test('an OpenAI key removes the search note', () => {
  assert.deepEqual(feats({ openaiKey: true }), [])
})
test('search note needs the local engine and no cloud embedding key', () => {
  assert.deepEqual(feats({ openaiKey: false, retrieval: 'keyword' }), [])
  assert.deepEqual(feats({ openaiKey: false, fireworksKey: true }), [])
})
test('a cloud engine whose key is missing falls back to local search', () => {
  assert.deepEqual(feats({ openaiKey: false, retrieval: 'openai' }), ['search'])
  assert.deepEqual(feats({ openaiKey: true, retrieval: 'fireworks' }), ['search'])
  assert.deepEqual(feats({ openaiKey: true, fireworksKey: true, retrieval: 'fireworks' }), [])
})
const all = { quickModel: 'decisions:luna', backgroundModel: 'anthropic:claude-haiku-5-5', localRuntime: true, quickLocal: true }
test('no keys: quick checks and background join the list', () => {
  assert.deepEqual(feats({ openaiKey: false, ...all }), ['search', 'quick-checks', 'background'])
})
test('a ChatGPT plan covers quick checks but not embeddings or Anthropic background', () => {
  assert.deepEqual(feats({ openaiKey: false, chatgptPlan: true, ...all }), ['search', 'background'])
  assert.deepEqual(feats({ openaiKey: false, chatgptPlan: true, ...all, backgroundModel: 'openai:gpt-6-luna' }), ['search'])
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
  assert.match(note(), /will not run until you turn on the Claude plan, sign in with ChatGPT or start a local model runtime/)
  assert.match(note(true), /run on a local model/)
})
