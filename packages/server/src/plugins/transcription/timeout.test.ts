import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAiTranscriber } from './transcriber.js'

test('QF-J 08: a stalled transcription call times out and is treated as unreachable', async () => {
  const t = openAiTranscriber({
    key: () => 'k',
    timeoutMs: 30,
    // waits for its abort signal, like a stalled network call
    fetch: ((_u: unknown, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))))) as typeof fetch,
  })
  const started = Date.now()
  await assert.rejects(t.transcribe({ bytes: Buffer.from('a'), mime: 'audio/wav' }))
  assert.ok(Date.now() - started < 5000)
})
