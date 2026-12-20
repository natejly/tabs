import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { setTools } from '../transcription/whisper.js'
import { slidingLimiter } from './limit.js'

beforeEach(() => { delete process.env.OPENAI_API_KEY; process.env.BOATHOUSE_VOICE_MOCK = '1'; setTools({ whisper: null, brew: null, ffmpeg: null }) })
afterEach(() => { delete process.env.BOATHOUSE_VOICE_MOCK; setTools(undefined) })

test('sliding limiter lets max through per window, then recovers', () => {
  let t = 0; const ok = slidingLimiter(2, 1000, () => t)
  assert.deepEqual([ok(), ok(), ok()], [true, true, false]); t = 1001; assert.equal(ok(), true)
})

test('GET /api/voice says dictation is unavailable with no local model; the mock transcribes; settings default', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const h = { authorization: 'Bearer tok' }
    const info = await (await app.request('/api/voice', { headers: h })).json() as { dictation: { available: boolean; reason?: string }; streaming: boolean; language: string }
    assert.deepEqual([info.dictation.available, info.dictation.reason, info.streaming, info.language], [false, 'not_installed', true, 'auto'])
    const r = await app.request('/api/voice/transcribe', { method: 'POST', headers: { ...h, 'content-type': 'audio/webm' }, body: new Uint8Array(4) })
    assert.deepEqual(await r.json(), { text: 'mocked transcript' })
    delete process.env.BOATHOUSE_VOICE_MOCK
    const bad = await app.request('/api/voice/transcribe?language=zz9x', { method: 'POST', headers: { ...h, 'content-type': 'audio/webm' }, body: new Uint8Array(4) })
    assert.equal(bad.status, 400)
    const none = await app.request('/api/voice/transcribe', { method: 'POST', headers: { ...h, 'content-type': 'audio/webm' }, body: new Uint8Array(4) })
    assert.equal(none.status, 503)
  } finally { cleanup() }
})
