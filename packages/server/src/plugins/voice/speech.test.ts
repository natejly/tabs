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
