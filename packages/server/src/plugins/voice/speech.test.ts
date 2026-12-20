import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TTS_INSTRUCTIONS, TTS_SPEED, openAiSpeech } from './speech.js'

test('synthesize sends prose, not markdown, and keeps the verbatim delivery brief', async () => {
  let body = ''
  const speech = openAiSpeech({
    key: () => 'k',
    fetch: async (_u, init) => {
      body = String(init?.body)
      return new Response(new Uint8Array([1]), { headers: { 'content-type': 'audio/wav' } })
    },
  })
  await speech.synthesize('# Hi\n- apples\n- bananas', { voice: 'nova' })
  const sent = JSON.parse(body) as { input: string; instructions: string; speed: number }
  assert.equal(sent.input, 'Hi. apples and bananas.')
  assert.equal(sent.instructions, TTS_INSTRUCTIONS)
  assert.equal(sent.speed, TTS_SPEED)
})

test('a TTS request that sits without headers is dropped after the timeout and retried once', async () => {
  let calls = 0
  const speech = openAiSpeech({
    key: () => 'k', headersMs: 20,
    fetch: (_u, init) => {
      calls++
      if (calls === 1) return new Promise((_r, rej) => init!.signal!.addEventListener('abort', () => rej(new Error('aborted')))) // stalls until the guard fires
      return Promise.resolve(new Response(new Uint8Array([1]), { headers: { 'content-type': 'audio/wav' } }))
    },
  })
  const { mime } = await speech.synthesize('Hello there friend.', { voice: 'nova' })
  assert.equal(calls, 2)
  assert.equal(mime, 'audio/wav')
})

test('a TTS request that stalls twice fails, and a caller abort is not retried', async () => {
  let calls = 0
  const hang = (_u: unknown, init?: RequestInit) => { calls++; return new Promise<Response>((_r, rej) => init!.signal!.addEventListener('abort', () => rej(new Error('aborted')))) }
  await assert.rejects(openAiSpeech({ key: () => 'k', headersMs: 10, fetch: hang as typeof fetch }).synthesize('Hello there.', { voice: 'nova' }))
  assert.equal(calls, 2)
  calls = 0
  const ac = new AbortController()
  const p = openAiSpeech({ key: () => 'k', headersMs: 5000, fetch: hang as typeof fetch }).synthesize('Hello there.', { voice: 'nova', signal: ac.signal })
  ac.abort()
  await assert.rejects(p)
  assert.equal(calls, 1)
})
