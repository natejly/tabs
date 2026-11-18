// Evals for dictation engines. Fetch is mocked. A voice turn is one pipeline send, not a second speech model.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { storeKey, removeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { markVerified } from '../../download.js'
import { MODEL_SHA256, setTools } from './whisper.js'

const KEY = 'sk-test-SECRETKEY1234'
const wav = new Uint8Array([1, 2, 3, 4])

test('fn dictation: a key uses the Whisper API, no key uses whisper.cpp, and neither dials a live host', async () => {
  const real = globalThis.fetch
  const calls: { url: string; init?: RequestInit }[] = []
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return Response.json({ text: '  mocked transcript  ' })
  }) as typeof fetch
  delete process.env.OPENAI_API_KEY
  delete process.env.BOATHOUSE_VOICE_MOCK
  setTools({ whisper: '/fake/whisper-cli', ffmpeg: '/fake/ffmpeg', brew: null })
  const local = makeCtx(new FakeClaude([]))
  const keyed = makeCtx(new FakeClaude([]))
  fs.mkdirSync(path.join(local.root, 'whisper'), { recursive: true })
  const wf = path.join(local.root, 'whisper', 'ggml-base.en.bin'); fs.writeFileSync(wf, 'x'); markVerified(wf, MODEL_SHA256['base.en']!)
  const execs: string[][] = []
  try {
    storeKey(keyed.ctx, 'openai', KEY)
    const appKey = createApp(keyed.ctx, 'tok')
    const auth = { authorization: 'Bearer tok', 'content-type': 'audio/wav' }
    const viaOpenAi = await appKey.request('/api/voice/transcribe?engine=openai', { method: 'POST', headers: auth, body: wav })
    assert.equal(viaOpenAi.status, 200)
    assert.deepEqual(await viaOpenAi.json(), { text: 'mocked transcript' })
    assert.equal(calls[0]!.url, 'https://api.openai.com/v1/audio/transcriptions')
    assert.equal((calls[0]!.init!.headers as Record<string, string>).authorization, `Bearer ${KEY}`)
    assert.equal((calls[0]!.init!.body as FormData).get('model'), 'gpt-transcribe')
    assert.ok((calls[0]!.init!.body as FormData).get('file') instanceof Blob)

    // No key, local model on disk: the default transcriber is whisper.cpp and fetch stays idle.
    const before = calls.length
    const { whisperTranscriber } = await import('./whisper.js')
    const heard = await whisperTranscriber(local.ctx, {
      execFile: async (file: string, args: string[]) => { execs.push([file, ...args]); return { stdout: '  from the mac  \n' } },
    }).transcribe({ bytes: Buffer.from(wav), mime: 'audio/wav' })
    assert.deepEqual(heard, { text: 'from the mac', engine: 'cli' })
    assert.equal(execs[0]![0], '/fake/whisper-cli')
    assert.equal(calls.length, before)
    const info = await (await createApp(local.ctx, 'tok').request('/api/voice', { headers: { authorization: 'Bearer tok' } })).json() as { transcriber: { chosen: string; openaiReady: boolean }; realtime: { available: boolean } }
    assert.equal(info.transcriber.chosen, 'local')
    assert.equal(info.transcriber.openaiReady, false)
    assert.equal(info.realtime.available, false)
  } finally {
    globalThis.fetch = real
    setTools(undefined)
    local.cleanup()
    keyed.cleanup()
  }
})

test('one utterance is one pipeline turn: goodbye ends the call, and there is no realtime session', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const headers = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const post = (text: string) => app.request('/api/voice/end-check', { method: 'POST', headers, body: JSON.stringify({ text }) })
    assert.equal(((await (await post('goodbye')).json()) as { end: boolean }).end, true)
    assert.equal(((await (await post('ok')).json()) as { end: boolean }).end, false)
    assert.equal(((await (await post('say bye to Sam for me')).json()) as { end: boolean }).end, false)
    assert.equal((await app.request('/api/voice/realtime/session', { method: 'POST', headers, body: '{}' })).status, 404)
  } finally { cleanup() }
})

test('a voice utterance that also calls voice_speak is still one reply', async () => {
  const claude = new FakeClaude([
    () => [text('Hello there.'), toolUse('tu1', 'voice_speak', { text: 'Hello there.' })],
    () => [text('And I will say that again.')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    storeKey(ctx, 'openai', KEY) // voice is ready, so voice_speak is actually in the turn
    ctx.settings.put({ loop: { toolSearch: 'off' } }, 'owner') // ctxtree's tools (on by default off Anthropic) push the list past the search threshold, which would defer voice_speak
    const id = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ['voice'] }).id
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'v1', text: 'hey how are you', voice: { model: 'fast' } })
    await ctx.loop.idle(id)
    const replies = ctx.tx.page(id).filter((e) => e.body.kind === 'assistant_text' && e.body.text.trim())
    assert.equal(replies.length, 1)
    assert.equal(replies[0]!.body.kind === 'assistant_text' ? replies[0]!.body.text : '', 'Hello there.')
    assert.equal(claude.calls.length, 1)
  } finally { cleanup() }
})

test('a pinned transcriber survives a key being added and removed', async () => {
  delete process.env.OPENAI_API_KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    storeKey(ctx, 'openai', KEY)
    assert.equal(ctx.slots.chosen('transcriber'), 'openai')
    ctx.settings.put({ capabilities: { transcriber: 'local' } }, 'owner')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    removeKey(ctx, 'openai')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    storeKey(ctx, 'openai', KEY)
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    ctx.settings.put({ capabilities: {} }, 'owner')
    assert.equal(ctx.slots.chosen('transcriber'), 'openai')
    removeKey(ctx, 'openai')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
  } finally { cleanup() }
})
