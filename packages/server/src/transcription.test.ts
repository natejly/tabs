import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from './http.js'
import { TranscriptionError } from './plugins/transcription/errors.js'
import { openAiFor, openAiTranscriber, resetTranscriberFallback } from './plugins/transcription/transcriber.js'
import { FakeClaude, makeCtx } from './testutil.js'

const KEY = 'sk-test-SECRETKEY1234'
const real = globalThis.fetch
type Call = { url: string; init: RequestInit }
let calls: Call[] = []
let reply: (c: Call) => Response | Promise<Response> = () => Response.json({ text: '  hello world \n' })
beforeEach(() => {
  delete process.env.OPENAI_API_KEY
  resetTranscriberFallback()
  calls = []
  reply = () => Response.json({ text: '  hello world \n' })
  globalThis.fetch = (async (url: string, init: RequestInit) => { const c = { url: String(url), init }; calls.push(c); return reply(c) }) as typeof fetch
})
afterEach(() => { globalThis.fetch = real; delete process.env.OPENAI_API_KEY })

// A pasted OpenAI key can no longer be stored, so `openAiFor(ctx)` never has one. The wire client is still the unit under test, with the key injected.
const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const auth = { authorization: 'Bearer tok' }
  const audio = { bytes: Buffer.from([1, 2, 3]), mime: 'audio/webm;codecs=opus' }
  const client = openAiTranscriber({ key: () => KEY, fetch: (u, i) => globalThis.fetch(u, i) })
  const tr = (opt: { fast?: boolean; language?: string } = {}, a = audio) => client.transcribe(a, opt)
  return { ...m, app, auth, tr }
}
const model = (c: Call) => (c.init.body as FormData).get('model')

test('status: without local whisper it needs a connection and says how to fix it; an OpenAI key (env or stored) no longer counts, and the hint does not ask for one', () => {
  const t = mk()
  try {
    const st = () => t.ctx.plugins.get('transcription')!.status!(t.ctx)
    const cold = st()
    assert.equal(cold.state, 'needs_connection')
    assert.ok(cold.state === 'needs_connection' && cold.hint && /whisper/i.test(cold.hint) && !/OpenAI/i.test(cold.hint), JSON.stringify(cold))
    process.env.OPENAI_API_KEY = KEY
    assert.equal(st().state, 'needs_connection')
  } finally { t.cleanup() }
})

test('GET /api/transcription never reports OpenAI ready (no key route); 401 without auth; only the voice plugin transcribe and speak routes remain', async () => {
  const b = mk()
  try {
    process.env.OPENAI_API_KEY = KEY
    const jb = (await (await b.app.request('/api/transcription', { headers: b.auth })).json()) as { transcriber: { openaiReady: boolean } }
    assert.equal(jb.transcriber.openaiReady, false)
    assert.equal((await b.app.request('/api/transcription')).status, 401)
    assert.equal((await b.app.request('/api/voice/transcribe', { method: 'POST', headers: b.auth })).status, 415) // the voice plugin's dictation route is back; an empty body is not audio
    assert.equal((await b.app.request('/api/voice/speak', { method: 'POST', headers: b.auth })).status, 400) // so is speak (an empty body is not text)
    for (const path of ['/api/voice', '/api/voice/turn']) assert.equal((await b.app.request(path, { method: 'POST', headers: b.auth })).status, 404, path)
  } finally { b.cleanup() }
})

test('transcribe: success sends multipart + bearer key, trims; language goes in languages[]', async () => {
  const t = mk()
  try {
    assert.deepEqual(await t.tr(), { text: 'hello world' })
    const c = calls[0]!
    assert.equal(c.url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal((c.init.headers as Record<string, string>).authorization, `Bearer ${KEY}`)
    assert.equal(model(c), 'gpt-transcribe')
    assert.ok((c.init.body as FormData).get('file') instanceof Blob)
    await t.tr({ fast: true, language: 'en' })
    assert.equal((calls[1]!.init.body as FormData).get('language'), null) // never the legacy field with gpt-transcribe
    assert.deepEqual((calls[1]!.init.body as FormData).getAll('languages[]'), ['en'])
  } finally { t.cleanup() }
})

test('partial: a model-access 404 does not flip the fallback', async () => {
  const tr = openAiTranscriber({ key: () => KEY, fetch: globalThis.fetch })
  reply = () => new Response('{"error":{"message":"model not found"}}', { status: 404 })
  await assert.rejects(tr.partial!({ bytes: Buffer.from('a'), mime: 'audio/wav' }))
  reply = () => Response.json({ text: 'x' })
  await tr.transcribe({ bytes: Buffer.from('a'), mime: 'audio/wav' })
  assert.equal(model(calls.at(-1)!), 'gpt-transcribe') // still not sticky
})

test('transcribe: model-access 404 retries with the legacy model once and sticks', async () => {
  const t = mk()
  try {
    reply = (c) => (model(c) === 'gpt-4o-transcribe' ? Response.json({ text: 'ok' }) : new Response('{"error":{"message":"The model does not exist"}}', { status: 404 }))
    assert.deepEqual(await t.tr(), { text: 'ok' })
    assert.deepEqual(calls.map(model), ['gpt-transcribe', 'gpt-4o-transcribe'])
    await t.tr({ fast: true, language: 'en' })
    assert.deepEqual(calls.map(model), ['gpt-transcribe', 'gpt-4o-transcribe', 'gpt-4o-transcribe'])
    assert.equal((calls[2]!.init.body as FormData).get('language'), 'en') // the legacy model keeps `language`
  } finally { t.cleanup() }
})

test('transcribe: a 400 about the audio does not switch models', async () => {
  const t = mk()
  try {
    reply = () => new Response('{"error":{"message":"Audio file might be corrupted"}}', { status: 400 })
    await assert.rejects(t.tr())
    assert.deepEqual(calls.map(model), ['gpt-transcribe'])
  } finally { t.cleanup() }
})

test('transcribe: upstream errors map to plain messages without key or body; empty transcript', async () => {
  const t = mk()
  try {
    for (const [status, re] of [[401, /didn't accept/], [429, /rate limiting/], [500, /had a problem/]] as const) {
      reply = () => new Response(`secret upstream ${KEY} body`, { status })
      const e = await t.tr().then(() => null, (x: unknown) => x as TranscriptionError)
      assert.ok(e instanceof TranscriptionError && e.status === 502 && e.code === 'provider')
      assert.match(e.message, re)
      assert.ok(!e.message.includes(KEY) && !e.message.includes('upstream'))
    }
    reply = () => new Response('{"error":{"code":"insufficient_quota"}}', { status: 429 })
    await assert.rejects(t.tr(), /out of credit/)
    globalThis.fetch = (async () => { throw new Error(`connect ${KEY}`) }) as typeof fetch
    await assert.rejects(t.tr(), (e: Error) => !e.message.includes(KEY))
    globalThis.fetch = (async () => Response.json({ text: '   ' })) as typeof fetch
    assert.deepEqual(await t.tr(), { text: '' })
  } finally { t.cleanup() }
})

test('transcriber contract: {text} string; empty -> ""; no key -> typed TranscriptionError', async () => {
  const mkT = (body: unknown, key: string | null = KEY) => openAiTranscriber({ key: () => key ?? undefined, fetch: (async () => Response.json(body)) as typeof fetch })
  const audio = { bytes: Buffer.from([1]), mime: 'audio/webm' }
  assert.deepEqual(await mkT({ text: ' hi ' }).transcribe(audio), { text: 'hi' })
  assert.deepEqual(await mkT({}).transcribe(audio), { text: '' })
  await assert.rejects(mkT({}, null).transcribe(audio), (e: unknown) => e instanceof TranscriptionError && e.status === 503 && e.code === 'no_key')
})
