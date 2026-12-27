import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, mintTestDevice } from '../../testutil.js'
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

test('POST /api/voice/speak: the mock plays a WAV, a missing key and bad input are refused, and Talk settings validate', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const speak = (b: unknown) => app.request('/api/voice/speak', { method: 'POST', headers: h, body: JSON.stringify(b) })
    const ok = await speak({ text: 'Hello there.', voice: 'marin' })
    assert.equal(ok.headers.get('content-type'), 'audio/wav')
    assert.equal(Buffer.from(await ok.arrayBuffer()).toString('ascii', 0, 4), 'RIFF')
    assert.equal((await speak({ text: '  ', voice: 'marin' })).status, 400)
    assert.equal((await speak({ text: 'Hi', voice: 'nobody' })).status, 400)
    assert.equal((await speak({ text: 'x'.repeat(4001), voice: 'marin' })).status, 413)
    delete process.env.BOATHOUSE_VOICE_MOCK
    assert.equal((await speak({ text: 'Hello there.', voice: 'marin' })).status, 503) // Tabs stores no OpenAI key
    const info = await (await app.request('/api/voice', { headers: h })).json() as { tts: { engine: string } }
    assert.equal(info.tts.engine, 'local')
    const put = (b: unknown) => app.request('/api/settings', { method: 'PUT', headers: h, body: JSON.stringify(b) })
    assert.equal((await put({ talkWpm: 400 })).status >= 400, true)
    assert.equal((await put({ talkListen: 'sometimes' })).status >= 400, true)
    assert.equal((await put({ talkWpm: 180, talkListen: 'ptt' })).status, 200)
    const got = await (await app.request('/api/settings', { headers: h })).json() as { talkWpm: number; talkListen: string; talkWake: boolean }
    assert.deepEqual([got.talkWpm, got.talkListen, got.talkWake], [180, 'ptt', false])
  } finally { cleanup() }
})

test('speak and transcribe refuse a web or bridge device token and accept an app device (sec-8-08)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const web = mintTestDevice(ctx, 'w', 'w', 'web')!.deviceToken, tg = mintTestDevice(ctx, 't', 't', 'telegram')!.deviceToken, ios = mintTestDevice(ctx, 'i', 'i', 'ios')!.deviceToken
    const call = (tok: string, path: string, type: string, body: BodyInit) => app.request(path, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': type }, body })
    const speak = (tok: string) => call(tok, '/api/voice/speak', 'application/json', JSON.stringify({ text: 'Hi', voice: 'marin' }))
    const transcribe = (tok: string) => call(tok, '/api/voice/transcribe', 'audio/webm', new Uint8Array(4))
    for (const tok of [web, tg]) { assert.equal((await speak(tok)).status, 403); assert.equal((await transcribe(tok)).status, 403) }
    assert.equal((await speak(ios)).status, 200)
    assert.equal((await transcribe(ios)).status, 200)
    const long = new Uint8Array(12 * 1024 * 1024) // the owner may dictate for longer than a paired device
    assert.equal((await call('tok', '/api/voice/transcribe', 'audio/webm', long)).status, 200)
    assert.equal((await call(ios, '/api/voice/transcribe', 'audio/webm', long)).status, 413)
    assert.equal((await call('tok', '/api/voice/transcribe', 'audio/webm', new Uint8Array(26 * 1024 * 1024))).status, 413)
    assert.equal((await speak('tok')).status, 200)
  } finally { cleanup() }
})
