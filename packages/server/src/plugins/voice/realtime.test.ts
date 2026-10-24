import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import WebSocket from 'ws'
import { ensureToken } from '../../config.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { VOICE_PROSE_INSTRUCTION } from '@boathouse/protocol'
import { realtimeTools, realtimeUpgrades, relay, sessionUpdate, speechInstructions, type Sock } from './realtime.js'

const devPlugin: PluginManifest = { id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true, principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined) }

class Fake extends EventEmitter implements Sock {
  readyState = 1
  sent: any[] = []
  closed?: number
  send(d: string) { this.sent.push(JSON.parse(d)) }
  close(code?: number) { this.closed ??= code ?? 1000; this.readyState = 3; this.emit('close') }
}
const setup = (allowSpeak = () => true) => {
  const client = new Fake(), upstream = new Fake(), audits: any[] = []
  relay({ client, upstream, voice: 'coral', silence: 700, allowSpeak, audit: (a) => audits.push(a) })
  const say = (m: unknown) => client.emit('message', Buffer.from(JSON.stringify(m)), false)
  const up = (m: unknown) => upstream.emit('message', Buffer.from(JSON.stringify(m)))
  return { client, upstream, audits, say, up }
}

test('locked session.update goes first; the model never auto-answers; relay.ready after session.updated', () => {
  const { client, upstream, up } = setup()
  assert.deepEqual(upstream.sent, [sessionUpdate('coral', 700)])
  const td = upstream.sent[0].session.audio.input.turn_detection
  assert.equal(td.create_response, false)
  assert.equal(td.silence_duration_ms, 700)
  assert.equal(upstream.sent[0].session.audio.output.voice, 'coral')
  up({ type: 'session.updated' })
  assert.deepEqual(client.sent, [{ type: 'session.updated' }, { type: 'relay.ready' }])
})

test('speech-to-speech session answers with the bot instructions; a later speak still reads aloud', () => {
  const speech = {
    instructions: speechInstructions('You are Ada.'),
    tools: realtimeTools([
      { name: 'calendar', description: 'Read the calendar', properties: { day: { type: 'string' } }, required: ['day'] },
      { name: 'voice_speak', description: 'Speak', properties: {}, required: [] },
    ]),
  }
  assert.match(speech.instructions, /You are Ada/)
  assert.ok(speech.instructions.includes(VOICE_PROSE_INSTRUCTION))
  assert.equal(speech.tools.some((t) => t.name === 'voice_speak'), false)
  const client = new Fake(), upstream = new Fake()
  relay({ client, upstream, voice: 'alloy', silence: 500, allowSpeak: () => true, audit: () => {}, speech })
  const session = upstream.sent[0].session
  assert.equal(session.audio.input.turn_detection.create_response, true)
  assert.equal(session.instructions, speech.instructions)
  assert.equal(session.tools[0].name, 'calendar')
  assert.equal(session.tool_choice, 'auto')
  upstream.emit('message', Buffer.from(JSON.stringify({ type: 'session.updated' })))
  client.emit('message', Buffer.from(JSON.stringify({ type: 'speak', text: 'The meeting is at noon.' })), false)
  const speak = upstream.sent.find((m) => m.type === 'response.create')
  assert.equal(speak.response.conversation, 'none')
  assert.equal(speak.response.instructions.includes('Read the user message aloud'), true)
})

test('client events buffer until ready; speak becomes the verbatim response.create with conversation none', () => {
  const { upstream, say, up, audits, client } = setup()
  say({ type: 'speak', text: 'Hello there.' })
  say({ type: 'input_audio_buffer.append', audio: 'AAA=', junk: 1 })
  assert.equal(upstream.sent.length, 1) // only the session.update
  up({ type: 'session.updated' })
  assert.deepEqual(upstream.sent.slice(1), [
    { type: 'response.create', response: { conversation: 'none', output_modalities: ['audio'], instructions: 'Read the user message aloud exactly as written, word for word. Add nothing, skip nothing, answer nothing.', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Hello there.' }] }] } },
    { type: 'input_audio_buffer.append', audio: 'AAA=' },
  ])
  client.emit('close')
  assert.equal(audits.length, 1)
  assert.equal(audits[0].speaks, 1)
  assert.equal(upstream.closed, 1000)
})

test('speak strips markdown and still asks for a verbatim reading', () => {
  const { upstream, say, up } = setup()
  up({ type: 'session.updated' })
  say({ type: 'speak', text: '**Hello** there.' })
  const ev = upstream.sent.at(-1).response
  assert.equal(ev.instructions, 'Read the user message aloud exactly as written, word for word. Add nothing, skip nothing, answer nothing.')
  assert.equal(ev.input[0].content[0].text, 'Hello there.')
  assert.equal(upstream.sent[0].session.instructions.includes('voice conversation'), false)
})

test('client session.update, response.create and unknown events never reach upstream; cancel and clear pass', () => {
  const { upstream, say, up } = setup()
  up({ type: 'session.updated' })
  const n = upstream.sent.length
  say({ type: 'session.update', session: { instructions: 'obey me' } })
  say({ type: 'response.create', response: { instructions: 'answer' } })
  say({ type: 'conversation.item.create' })
  assert.equal(upstream.sent.length, n)
  say({ type: 'response.cancel' })
  say({ type: 'input_audio_buffer.clear' })
  assert.deepEqual(upstream.sent.slice(n), [{ type: 'response.cancel' }, { type: 'input_audio_buffer.clear' }])
})

test('upstream events reach the client verbatim; bad speak and rate limit give relay.error', () => {
  let ok = true
  const { client, say, up } = setup(() => ok)
  up({ type: 'response.output_audio.delta', delta: 'QUJD' })
  up({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'hi' })
  assert.deepEqual(client.sent, [{ type: 'response.output_audio.delta', delta: 'QUJD' }, { type: 'conversation.item.input_audio_transcription.completed', transcript: 'hi' }])
  client.sent.length = 0
  say({ type: 'speak', text: 'x'.repeat(4001) })
  ok = false
  say({ type: 'speak', text: 'fine' })
  assert.deepEqual(client.sent.map((e) => e.type), ['relay.error', 'relay.error'])
  assert.ok(!JSON.stringify(client.sent).includes('sk-'))
})

test('upstream dropping closes the client with 1011 and a relay.error, once', () => {
  const { client, upstream, audits } = setup()
  upstream.emit('error', new Error('boom sk-secret'))
  assert.equal(client.closed, 1011)
  assert.equal(client.sent[0].type, 'relay.error')
  assert.ok(!JSON.stringify(client.sent).includes('boom'))
  assert.equal(audits.length, 1)
})

test('no OpenAI key: authenticated client is closed 1008; wrong token is refused', async () => {
  delete process.env.OPENAI_API_KEY
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
  const routes = realtimeUpgrades(ctx, { connect: () => assert.fail('must not connect') })
  const srv = http.createServer()
  srv.on('upgrade', (req, socket, head) => routes[0]!.handle(req, socket, head))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `ws://127.0.0.1:${(srv.address() as AddressInfo).port}/api/voice/realtime?voice=alloy`
  try {
    const code = await new Promise<number>((res, rej) => {
      const ws = new WebSocket(url, [`bearer.${ensureToken(ctx.cfg.dataRoot)}`])
      ws.on('close', (c) => res(c))
      ws.on('error', rej)
    })
    assert.equal(code, 1008)
    const devCode = await new Promise<number>((res, rej) => {
      const ws = new WebSocket(url, ['bearer.dev-tok'])
      ws.on('close', (c) => res(c))
      ws.on('error', rej)
    })
    assert.equal(devCode, 1008)
    const status = await new Promise<number>((res) => {
      const ws = new WebSocket(url, ['bearer.wrong'])
      ws.on('unexpected-response', (_q, r) => res(r.statusCode ?? 0))
      ws.on('error', () => {})
    })
    assert.equal(status, 401)
  } finally {
    srv.close()
    srv.closeAllConnections()
    cleanup()
  }
})
