import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { SlotError } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { speechFor } from './speech.js'
import { transcriberFor } from './index.js'
import { bridge } from './live.js'
import { markVerified } from '../../download.js'
import { MODEL_SHA256, setTools } from './whisper.js'

beforeEach(() => { delete process.env.OPENAI_API_KEY; setTools({ whisper: '/fake/whisper-cli', brew: null, ffmpeg: null }) })
afterEach(() => { delete process.env.OPENAI_API_KEY; setTools(undefined) })

const mk = (model = true) => {
  const m = makeCtx(new FakeClaude([]))
  if (model) { fs.mkdirSync(path.join(m.root, 'whisper'), { recursive: true }); const f = path.join(m.root, 'whisper', 'ggml-base.en.bin'); fs.writeFileSync(f, 'x'); markVerified(f, MODEL_SHA256['base.en']!) }
  m.ctx.settings.put({ capabilities: { transcriber: 'openai' } }, 'owner')
  return m
}
const wav = { bytes: Buffer.from('abc'), mime: 'audio/wav' }
const exec = { execFile: async () => ({ stdout: ' local text ' }) }
const rows = (ctx: ReturnType<typeof mk>['ctx']) => ctx.db.prepare('SELECT source, model, billing FROM usage_calls ORDER BY at').all() as { source: string; model: string; billing: string }[]

test('STT: OpenAI chosen, no key, local ready -> local whisper (billing local); not ready -> 503 no_key', async () => {
  const { ctx, cleanup } = mk()
  try {
    const t = transcriberFor(ctx, exec)
    assert.equal((await t.transcribe(wav)).text, 'local text')
    assert.deepEqual(rows(ctx).map((r) => [r.source, r.billing]), [['stt', 'local']])
    const j = (await (await createApp(ctx, 'tok').request('/api/voice', { headers: { authorization: 'Bearer tok' } })).json()) as { dictation: unknown; transcriber: unknown; tts: unknown }
    assert.deepEqual(j.dictation, { available: true })
    assert.deepEqual(j.transcriber, { chosen: 'openai', effective: 'local', openaiReady: false, fallback: true })
    assert.deepEqual(j.tts, { engine: 'local' })
    setTools({ whisper: null })
    assert.throws(() => transcriberFor(ctx, exec), (e) => e instanceof SlotError)
    const r = await createApp(ctx, 'tok').request('/api/voice/transcribe', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'audio/wav' }, body: new Uint8Array([1, 2, 3]) })
    assert.equal(r.status, 503)
    assert.equal(((await r.json()) as { error: string }).error, 'no_key')
  } finally { cleanup() }
})

test('STT: with a key OpenAI is used and recorded; 429 / outage / offline fall back to local', async () => {
  const { ctx, cleanup } = mk()
  try {
    storeKey(ctx, 'openai', 'sk-test-SECRETKEY1234')
    let mode: 'ok' | '429' | 'down' | 'offline' = 'ok'
    const fetch = (async () => {
      if (mode === 'offline') throw new Error('ENOTFOUND')
      return mode === 'ok' ? new Response(JSON.stringify({ text: 'cloud', usage: { input_tokens: 40, output_tokens: 3 } })) : new Response('{}', { status: mode === '429' ? 429 : 503 })
    }) as typeof globalThis.fetch
    const t = transcriberFor(ctx, { ...exec, fetch })
    assert.equal((await t.transcribe(wav)).text, 'cloud')
    for (mode of ['429', 'down', 'offline'] as const) assert.equal((await t.transcribe(wav)).text, 'local text', mode)
    assert.deepEqual(rows(ctx).map((r) => [r.source, r.billing]), [['stt', 'api_key'], ['stt', 'local'], ['stt', 'local'], ['stt', 'local']])
    assert.equal(rows(ctx)[0]!.model, 'openai:gpt-transcribe')
    const row = ctx.db.prepare('SELECT input, output, usd FROM usage_calls WHERE billing = ?').get('api_key') as { input: number; output: number; usd: number }
    assert.deepEqual([row.input, row.output], [40, 3])
    assert.ok(row.usd > 0)
  } finally { cleanup() }
})

test('STT: a rejected key (401/403) is surfaced, not hidden by local whisper', async () => {
  const { ctx, cleanup } = mk()
  try {
    storeKey(ctx, 'openai', 'sk-test-SECRETKEY1234')
    for (const status of [401, 403]) {
      const t = transcriberFor(ctx, { ...exec, fetch: (async () => new Response('{}', { status })) as typeof globalThis.fetch })
      await assert.rejects(t.transcribe(wav), (e: Error) => /didn't accept the key/.test(e.message))
    }
    assert.deepEqual(rows(ctx), [])
  } finally { cleanup() }
})

test('TTS: no key is a clean 503 no_key; a spoken chunk is a tts ledger row', async () => {
  const { ctx, cleanup } = mk()
  try {
    const r = await createApp(ctx, 'tok').request('/api/voice/speak', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello there', voice: 'alloy' }) })
    assert.equal(r.status, 503)
    assert.equal(((await r.json()) as { error: string }).error, 'no_key')
    storeKey(ctx, 'openai', 'sk-test-SECRETKEY1234')
    const sp = speechFor(ctx, { fetch: (async () => new Response(new Uint8Array([1]))) as typeof globalThis.fetch })
    await sp.synthesize('hello there', { voice: 'alloy' })
    assert.deepEqual(rows(ctx).map((x) => x.source), ['tts'])
    assert.ok((ctx.usage.report(1).rows[0]!.usd ?? 0) > 0)
  } finally { cleanup() }
})

test('Realtime: the completed event records a realtime row', () => {
  const got: unknown[] = []
  const h: Record<string, (...a: unknown[]) => void> = {}
  const up = { send() {}, close() {}, on: (ev: string, f: (...a: unknown[]) => void) => { h[ev] = f }, readyState: 1 }
  bridge({ send() {}, close() {} }, 'k', { onUsage: (u) => got.push(u) }, { connect: () => up })
  h.message!(JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'i', transcript: 'hi', usage: { input_tokens: 9, output_tokens: 2 } }))
  assert.deepEqual(got, [{ input_tokens: 9, output_tokens: 2 }])
})

