import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { createApp } from './http.js'
import { slidingLimiter } from './plugins/voice/limit.js'
import { OPENAI_VOICES, TTS_INSTRUCTIONS, TTS_SPEED, openAiSpeech } from './plugins/voice/speech.js'
import { openAiTranscriber, resetTranscriberFallback } from './plugins/voice/transcriber.js'
import { VoiceError } from './plugins/voice/errors.js'
import { storeKey } from './providers/keys.js'
import { FakeClaude, makeCtx, text } from './testutil.js'

const KEY = 'sk-test-SECRETKEY1234'
const real = globalThis.fetch
type Call = { url: string; init: RequestInit }
let calls: Call[] = []
let reply: (c: Call) => Response | Promise<Response> = () => Response.json({ text: '  hello world \n' })
beforeEach(() => {
  delete process.env.OPENAI_API_KEY
  delete process.env.BOATHOUSE_VOICE_MOCK
  resetTranscriberFallback()
  calls = []
  reply = () => Response.json({ text: '  hello world \n' })
  globalThis.fetch = (async (url: string, init: RequestInit) => { const c = { url: String(url), init }; calls.push(c); return reply(c) }) as typeof fetch
})
afterEach(() => { globalThis.fetch = real; delete process.env.OPENAI_API_KEY })

const mk = (key = true) => {
  const m = makeCtx(new FakeClaude([]))
  if (key) storeKey(m.ctx, 'openai', KEY)
  const app = createApp(m.ctx, 'tok')
  const auth = { authorization: 'Bearer tok' }
  const tr = (body: BodyInit = new Uint8Array([1, 2, 3]), type = 'audio/webm;codecs=opus', q = '') =>
    app.request(`/api/voice/transcribe${q}`, { method: 'POST', headers: { ...auth, 'content-type': type }, body })
  const sp = (b: unknown) => app.request('/api/voice/speak', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(b) })
  return { ...m, app, auth, tr, sp }
}
const model = (c: Call) => (c.init.body as FormData).get('model')

test('voice_speak tells the app to speak and does not keep the words in the audit shape', async () => {
  const t = mk(false)
  try {
    const tool = t.ctx.plugins.get('voice')!.tools.find((x) => x.name === 'voice_speak')!
    assert.deepEqual(tool.auditRedact, ['text'])
    assert.match(await tool.run({ text: '  hello there  ' }, {} as never), /speak/i)
    await assert.rejects(tool.run({ text: '   ' }, {} as never))
  } finally { t.cleanup() }
})

test('transcribe ?engine= uses that engine and rejects an unknown one', async () => {
  const t = mk(true)
  try {
    assert.equal((await t.tr(new Uint8Array([1, 2, 3]), 'audio/wav', '?engine=nope')).status, 400)
    const ok = await t.tr(new Uint8Array([1, 2, 3]), 'audio/wav', '?engine=openai')
    assert.equal(ok.status, 200)
    assert.equal(model(calls.at(-1)!), 'gpt-transcribe')
  } finally { t.cleanup() }
})

test('status: no key needs_connection; env or stored key ready', () => {
  const t = mk(false)
  try {
    assert.equal(t.ctx.plugins.get('voice')!.status!(t.ctx).state, 'needs_connection')
    process.env.OPENAI_API_KEY = KEY
    assert.equal(t.ctx.plugins.get('voice')!.status!(t.ctx).state, 'ready')
    delete process.env.OPENAI_API_KEY
    storeKey(t.ctx, 'openai', KEY)
    assert.equal(t.ctx.plugins.get('voice')!.status!(t.ctx).state, 'ready')
  } finally { t.cleanup() }
})

test('GET /api/voice reflects key presence; 401 without auth', async () => {
  const a = mk(false), b = mk(true)
  try {
    // the default engine is now local: with no key and no whisper there is no dictation; a key alone works through the fallback
    const ja = (await (await a.app.request('/api/voice', { headers: a.auth })).json()) as Record<string, unknown>
    const jb = (await (await b.app.request('/api/voice', { headers: b.auth })).json()) as Record<string, unknown>
    assert.deepEqual([ja.dictation, ja.openaiVoices], [{ available: false, reason: 'not_installed' }, []])
    assert.deepEqual([jb.dictation, jb.openaiVoices], [{ available: true }, OPENAI_VOICES])
    assert.equal((await b.app.request('/api/voice')).status, 401)
  } finally { a.cleanup(); b.cleanup() }
})

test('transcribe: success sends multipart + bearer key, trims; ?fast and ?language', async () => {
  const t = mk()
  try {
    const r = await t.tr()
    assert.deepEqual(await r.json(), { text: 'hello world' })
    const c = calls[0]!
    assert.equal(c.url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal((c.init.headers as Record<string, string>).authorization, `Bearer ${KEY}`)
    assert.equal(model(c), 'gpt-transcribe')
    assert.ok((c.init.body as FormData).get('file') instanceof Blob)
    await t.tr(undefined, 'audio/wav', '?fast=1&language=en')
    assert.equal(model(calls[1]!), 'gpt-transcribe')
    assert.equal((calls[1]!.init.body as FormData).get('language'), null) // never the legacy field with gpt-transcribe
    assert.deepEqual((calls[1]!.init.body as FormData).getAll('languages[]'), ['en'])
  } finally { t.cleanup() }
})

test('transcribe: 415, 413, 503, 401', async () => {
  const t = mk(), n = mk(false)
  try {
    assert.equal((await t.tr(undefined, 'text/plain')).status, 415)
    assert.equal((await t.app.request('/api/voice/transcribe', { method: 'POST', headers: t.auth, body: 'x' })).status, 415)
    assert.equal((await t.tr(new Uint8Array(10 * 1024 * 1024 + 1))).status, 413)
    const r = await n.tr()
    assert.equal(r.status, 503)
    assert.equal(((await r.json()) as { error: string }).error, 'no_key')
    assert.equal(calls.length, 0)
    assert.equal((await t.app.request('/api/voice/transcribe', { method: 'POST', headers: { 'content-type': 'audio/webm' }, body: 'x' })).status, 401)
    assert.equal((await t.app.request('/api/voice/speak', { method: 'POST', body: '{}' })).status, 401)
  } finally { t.cleanup(); n.cleanup() }
})

test('limits: finals have their own 30/min; speak (120/min) and partial/spec traffic can never starve a final', async () => {
  const t = mk()
  try {
    reply = () => new Response('wav', { headers: { 'content-type': 'audio/wav' } })
    for (let i = 0; i < 120; i++) assert.equal((await t.sp({ text: 'hi', voice: 'nova' })).status, 200)
    assert.equal((await t.sp({ text: 'hi', voice: 'nova' })).status, 429) // speak exhausted...
    reply = () => Response.json({ text: 'x' })
    for (let i = 0; i < 120; i++) assert.equal((await t.tr(undefined, undefined, i % 2 ? '?partial=1' : '?fast=1&spec=1')).status, 200)
    assert.equal((await t.tr(undefined, undefined, '?spec=1')).status, 429) // ...and so is the partial/spec bucket
    for (let i = 0; i < 30; i++) assert.equal((await t.tr()).status, 200) // ...yet every final still goes through
    assert.equal((await t.tr()).status, 429)
  } finally { t.cleanup() }
})

test('transcribe ?partial=1: gpt-transcribe, own limiter, does not touch the fallback or the main budget', async () => {
  const t = mk()
  try {
    assert.equal((await t.tr(undefined, undefined, '?partial=1')).status, 200)
    assert.equal(model(calls[0]!), 'gpt-transcribe')
    for (let i = 0; i < 29; i++) assert.equal((await t.tr(undefined, undefined, '?partial=1')).status, 200) // past 30 partials: main budget untouched
    assert.equal((await t.tr()).status, 200)
    for (let i = 0; i < 90; i++) await t.tr(undefined, undefined, '?partial=1')
    assert.equal((await t.tr(undefined, undefined, '?partial=1')).status, 429)
    assert.equal((await t.tr()).status, 200)
  } finally { t.cleanup() }
})

test('partial: a model-access 404 does not flip the fallback; the legacy model only once it is set; slot without partial uses fast transcribe', async () => {
  const tr = openAiTranscriber({ key: () => KEY, fetch: globalThis.fetch })
  reply = () => new Response('{"error":{"message":"model not found"}}', { status: 404 })
  await assert.rejects(tr.partial!({ bytes: Buffer.from('a'), mime: 'audio/wav' }))
  reply = () => Response.json({ text: 'x' })
  await tr.transcribe({ bytes: Buffer.from('a'), mime: 'audio/wav' })
  assert.equal(model(calls.at(-1)!), 'gpt-transcribe') // still not sticky
  const t = mk()
  try {
    t.ctx.settings.put({ capabilities: { transcriber: 'openai' } }, 'owner') // the default is local now; pin the engine this test mutates
    const slot = t.ctx.slots.get('transcriber')
    const seen: unknown[] = []
    const orig = slot.partial
    ;(slot as { partial?: unknown }).partial = undefined
    ;(slot as { transcribe: unknown }).transcribe = async (_a: unknown, o: unknown) => { seen.push(o); return { text: 'ok' } }
    assert.equal(await (await t.tr(undefined, undefined, '?partial=1')).json().then((j: { text: string }) => j.text), 'ok')
    assert.deepEqual(seen, [{ fast: true, language: undefined }])
    void orig
  } finally { t.cleanup() }
})

test('limiter: sliding window with injected clock', () => {
  let now = 0
  const ok = slidingLimiter(2, 1000, () => now)
  assert.deepEqual([ok(), ok(), ok()], [true, true, false])
  now = 1001
  assert.equal(ok(), true)
})

test('transcribe: model-access 404 retries with the legacy model once and sticks', async () => {
  const t = mk()
  try {
    reply = (c) => (model(c) === 'gpt-4o-transcribe' ? Response.json({ text: 'ok' }) : new Response('{"error":{"message":"The model does not exist"}}', { status: 404 }))
    assert.deepEqual(await (await t.tr()).json(), { text: 'ok' })
    assert.deepEqual(calls.map(model), ['gpt-transcribe', 'gpt-4o-transcribe'])
    await t.tr(undefined, 'audio/webm', '?fast=1&language=en')
    assert.deepEqual(calls.map(model), ['gpt-transcribe', 'gpt-4o-transcribe', 'gpt-4o-transcribe'])
    assert.equal((calls[2]!.init.body as FormData).get('language'), 'en') // the legacy model keeps `language`
  } finally { t.cleanup() }
})

test('transcribe: a 400 about the audio does not switch models; a bad language is dropped', async () => {
  const t = mk()
  try {
    reply = () => new Response('{"error":{"message":"Audio file might be corrupted"}}', { status: 400 })
    assert.equal((await t.tr(undefined, 'audio/webm', '?language=en;rm')).status, 502)
    assert.deepEqual(calls.map(model), ['gpt-transcribe'])
    assert.equal((calls[0]!.init.body as FormData).get('language'), null)
    reply = () => Response.json({ text: 'ok' })
    await t.tr(undefined, 'audio/webm', '?language=en')
    assert.equal(model(calls[1]!), 'gpt-transcribe')
    assert.deepEqual((calls[1]!.init.body as FormData).getAll('languages[]'), ['en'])
  } finally { t.cleanup() }
})

test('transcribe: upstream errors map to plain 502s without key or body; empty transcript', async () => {
  const t = mk()
  try {
    for (const [status, re] of [[401, /didn't accept/], [429, /rate limiting/], [500, /had a problem/]] as const) {
      reply = () => new Response(`secret upstream ${KEY} body`, { status })
      const r = await t.tr()
      const txt = await r.text()
      assert.equal(r.status, 502)
      assert.equal((JSON.parse(txt) as { error: string }).error, 'provider')
      assert.match(txt, re)
      assert.ok(!txt.includes(KEY) && !txt.includes('upstream'))
    }
    reply = () => new Response('{"error":{"code":"insufficient_quota"}}', { status: 429 })
    assert.match(await (await t.tr()).text(), /out of credit/)
    globalThis.fetch = (async () => { throw new Error(`connect ${KEY}`) }) as typeof fetch
    const r = await t.tr()
    assert.equal(r.status, 502)
    assert.ok(!(await r.text()).includes(KEY))
    reply = () => Response.json({ text: '   ' })
    globalThis.fetch = (async (u: string, i: RequestInit) => reply({ url: u, init: i })) as typeof fetch
    assert.deepEqual(await (await t.tr()).json(), { text: '' })
  } finally { t.cleanup() }
})

test('speak: 413, 400, streams audio/wav with the right request', async () => {
  const t = mk()
  try {
    assert.equal((await t.sp({ text: 'x'.repeat(4001), voice: 'nova' })).status, 413)
    assert.equal((await t.sp({ text: 'x'.repeat(200_000), voice: 'nova' })).status, 413) // rejected by the body limit, never parsed
    assert.equal((await t.sp({ text: 'hi', voice: 'bogus' })).status, 400)
    assert.equal(calls.length, 0)
    reply = () => new Response(new Uint8Array([9, 9, 9]), { headers: { 'content-type': 'audio/wav' } })
    const r = await t.sp({ text: 'hi', voice: 'nova' })
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('content-type'), 'audio/wav')
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [9, 9, 9])
    assert.deepEqual(JSON.parse(calls[0]!.init.body as string), { model: 'gpt-4o-mini-tts', input: 'hi', voice: 'nova', response_format: 'wav', speed: TTS_SPEED, instructions: TTS_INSTRUCTIONS })
    reply = () => new Response('nope', { status: 401 })
    assert.equal((await t.sp({ text: 'hi', voice: 'nova' })).status, 502)
    const n = mk(false)
    assert.equal((await n.sp({ text: 'hi', voice: 'nova' })).status, 503)
    n.cleanup()
  } finally { t.cleanup() }
})

test('audit rows hold counts only; key and text never appear in responses or audit', async () => {
  const t = mk()
  try {
    reply = (c) => (c.url.endsWith('speech') ? new Response('a') : Response.json({ text: 'my private words' }))
    const r = await t.tr()
    const s = await t.sp({ text: 'private speech text', voice: 'nova' })
    await s.arrayBuffer()
    reply = () => new Response('x', { status: 500 })
    await t.tr()
    const rows = t.ctx.audit.list({ limit: 50 }).filter((e) => e.kind.startsWith('voice.'))
    assert.equal(rows.length, 3)
    const dump = JSON.stringify(rows)
    assert.ok(!dump.includes(KEY) && !dump.includes('private'))
    assert.deepEqual(rows.map((e) => Object.keys(e.data).sort()).flat().sort(), ['bytes', 'bytes', 'chars', 'ms', 'ms', 'ms', 'ok', 'ok', 'ok'])
    assert.ok(!(await r.text()).includes(KEY))
  } finally { t.cleanup() }
})

// Adapters with an injected fetch (no ctx).
test('transcriber contract: {text} string; empty -> ""; no key -> typed VoiceError', async () => {
  const mkT = (body: unknown, key: string | null = KEY) => openAiTranscriber({ key: () => key ?? undefined, fetch: (async () => Response.json(body)) as typeof fetch })
  const audio = { bytes: Buffer.from([1]), mime: 'audio/webm' }
  assert.deepEqual(await mkT({ text: ' hi ' }).transcribe(audio), { text: 'hi' })
  assert.deepEqual(await mkT({}).transcribe(audio), { text: '' })
  await assert.rejects(mkT({}, null).transcribe(audio), (e: unknown) => e instanceof VoiceError && e.status === 503 && e.code === 'no_key')
})

test('speech adapter: error mapping hides key and body', async () => {
  const s = openAiSpeech({ key: () => KEY, fetch: (async () => new Response(`bad ${KEY}`, { status: 429 })) as typeof fetch })
  await assert.rejects(s.synthesize('hi', { voice: 'nova' }), (e: unknown) => e instanceof VoiceError && e.status === 502 && !e.message.includes(KEY) && /rate limiting/.test(e.message))
})

test('Voice is listed as a plugin; off: routes 404, tools gone, local engine not offered; back on restores', async () => {
  const t = mk(true)
  try {
    const rows = (await (await t.app.request('/api/apps', { headers: t.auth })).json()) as { id: string; enabledGlobally: boolean }[]
    assert.equal(rows.find((r) => r.id === 'voice')?.enabledGlobally, true)
    const main = t.ctx.agents.list().find((a) => a.isMain)!
    assert.ok(t.ctx.plugins.activeFor(main).some((m) => m.id === 'voice'))
    assert.ok(t.ctx.slots.providers('transcriber').some((p) => p.p.id === 'local'))
    t.ctx.settings.put({ disabledPlugins: ['voice'] }, 'owner')
    assert.equal((await t.tr()).status, 404)
    assert.equal((await t.app.request('/api/voice', { headers: t.auth })).status, 404)
    assert.equal(calls.length, 0)
    assert.ok(!t.ctx.plugins.activeFor(main).some((m) => m.id === 'voice'))
    assert.equal(t.ctx.slots.providers('transcriber').length, 0)
    assert.equal(t.ctx.settings.get().disabledPlugins.includes('voice'), true)
    t.ctx.settings.put({ disabledPlugins: [] }, 'owner')
    assert.equal((await t.tr()).status, 200)
  } finally { t.cleanup() }
})

test('call start warms the TTS connection only with a key and only while voice is on; call off drops nothing it should not', async () => {
  const t = mk(true)
  try {
    const main = t.ctx.agents.list().find((a) => a.isMain)!
    const live = (on: boolean) => t.app.request('/api/voice/live', { method: 'POST', headers: { ...t.auth, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: main.id, on }) })
    assert.equal((await live(true)).status, 200)
    assert.ok(calls.some((c) => c.url === 'https://api.openai.com/v1/models'))
    calls = []
    assert.equal((await live(false)).status, 200)
    assert.equal(calls.length, 0)
    t.ctx.settings.put({ disabledPlugins: ['voice'] }, 'owner')
    assert.equal((await live(true)).status, 404)
    assert.equal(calls.length, 0)
  } finally { t.cleanup() }
  const none = mk(false)
  try {
    const main = none.ctx.agents.list().find((a) => a.isMain)!
    await none.app.request('/api/voice/live', { method: 'POST', headers: { ...none.auth, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: main.id, on: true }) })
    assert.equal(calls.length, 0)
  } finally { none.cleanup() }
})

test('/api/voice/turn takes an optional model mode and falls back to auto for anything else', async () => {
  const claude = new FakeClaude([() => [text('One.')], () => [text('Two.')], () => [text('Three.')]])
  const m = makeCtx(claude)
  try {
    const main = m.ctx.agents.ensureMain()
    const app = createApp(m.ctx, 'tok')
    const turn = async (model: unknown) => (await app.request('/api/voice/turn', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ agentId: main.id, text: 'hi there', model }) })).text()
    assert.match(await turn('same'), /"done":true/)
    assert.match(await turn('bogus'), /"done":true/)
    assert.match(await turn(undefined), /"done":true/)
    const [same, bogus, auto] = claude.calls.map((c) => c.model)
    assert.equal(same, m.ctx.settings.modelFor(main))
    assert.notEqual(bogus, same)
    assert.equal(bogus, auto)
  } finally { m.cleanup() }
})
