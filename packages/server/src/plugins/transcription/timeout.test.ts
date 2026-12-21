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
  const keepAlive = setTimeout(() => {}, 10_000) // AbortSignal.timeout does not hold the loop open; the real server has other handles
  try { await assert.rejects(t.transcribe({ bytes: Buffer.from('a'), mime: 'audio/wav' })) } finally { clearTimeout(keepAlive) }
  assert.ok(Date.now() - started < 5000)
})
