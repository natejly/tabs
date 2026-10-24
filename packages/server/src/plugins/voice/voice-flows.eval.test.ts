// Evals for dictation engines and the hands-free Realtime relay. Fetch and the upstream socket are mocks.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import WebSocket from 'ws'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { storeKey, removeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { sessionUpdate, realtimeUpgrades, type Sock } from './realtime.js'
import { setTools } from './whisper.js'

const KEY = 'sk-test-SECRETKEY1234'
const wav = new Uint8Array([1, 2, 3, 4])

class Fake extends EventEmitter implements Sock {
  readyState = 1
  sent: any[] = []
  closed?: number
  send(d: string) { this.sent.push(JSON.parse(d)) }
  close(code?: number) { this.closed ??= code ?? 1000; this.readyState = 3; this.emit('close') }
  ping() {}
  terminate() { this.close() }
}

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
  fs.writeFileSync(path.join(local.root, 'whisper', 'ggml-base.en.bin'), 'x')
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
    assert.equal((calls[0]!.init!.body as FormData).get('model'), 'gpt-4o-transcribe')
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

test('hands-free realtime relays a mock socket and the model only reads aloud', async () => {
  delete process.env.OPENAI_API_KEY
  delete process.env.BOATHOUSE_VOICE_MOCK
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  storeKey(ctx, 'openai', KEY)
  const upstreams: Fake[] = []
  let dialed: { url: string; headers: Record<string, string> } | null = null
  const routes = realtimeUpgrades(ctx, {
    connect: (url, headers) => {
      dialed = { url, headers }
      const u = new Fake()
      upstreams.push(u)
      return u
    },
  })
  const srv = http.createServer()
  srv.on('upgrade', (req, socket, head) => routes[0]!.handle(req, socket, head))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as AddressInfo).port
  const url = `ws://127.0.0.1:${port}/api/voice/realtime?voice=alloy&silence=700`
  try {
    const client = new WebSocket(url, [`bearer.${ensureToken(ctx.cfg.dataRoot)}`])
    await new Promise<void>((res, rej) => { client.on('open', () => res()); client.on('error', rej) })
    const up = upstreams[0]!
    assert.equal(dialed!.url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime')
    assert.equal(dialed!.headers.authorization, `Bearer ${KEY}`)
    assert.equal(up.sent[0].session.audio.input.turn_detection.create_response, false)
    assert.deepEqual(up.sent[0], sessionUpdate('alloy', 700))
    up.emit('message', Buffer.from(JSON.stringify({ type: 'session.updated' })))
    client.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: 'AAA=', junk: 1 }))
    client.send(JSON.stringify({ type: 'speak', text: 'On it.' }))
    client.send(JSON.stringify({ type: 'response.create', response: { instructions: 'answer the owner' } }))
    const deadline = Date.now() + 1000
    while (!up.sent.some((m) => m.type === 'response.create')) {
      if (Date.now() > deadline) break
      await new Promise((r) => setTimeout(r, 10))
    }
    const types = up.sent.map((m) => m.type)
    assert.ok(types.includes('input_audio_buffer.append'))
    assert.equal(types.includes('response.create'), true)
    const speak = up.sent.find((m) => m.type === 'response.create')
    assert.equal(speak.response.conversation, 'none')
    assert.equal(speak.response.instructions.includes('Read the user message aloud'), true)
    assert.equal(JSON.stringify(speak).includes('answer the owner'), false)
    assert.equal(up.sent.filter((m) => m.type === 'response.create').length, 1)
    client.close()
    await new Promise((r) => client.once('close', r))
    await new Promise((r) => setTimeout(r, 50))
  } finally {
    srv.close()
    srv.closeAllConnections?.()
    cleanup()
  }
})

test('a pinned transcriber survives a key being added and removed', async () => {
  delete process.env.OPENAI_API_KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    storeKey(ctx, 'openai', KEY)
    assert.equal(ctx.slots.chosen('transcriber'), 'openai')
    ctx.settings.put({ capabilities: { transcriber: 'local' } })
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    removeKey(ctx, 'openai')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    storeKey(ctx, 'openai', KEY)
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
    ctx.settings.put({ capabilities: {} })
    assert.equal(ctx.slots.chosen('transcriber'), 'openai')
    removeKey(ctx, 'openai')
    assert.equal(ctx.slots.chosen('transcriber'), 'local')
  } finally { cleanup() }
})
