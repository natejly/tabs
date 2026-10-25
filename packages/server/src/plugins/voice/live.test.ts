import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bridge, cleanKeywords, liveSession, LIVE_MODEL, to24k, UPSTREAM_URL } from './live.js'

test('liveSession: gpt-live-transcribe, low delay, no server VAD, bot name as keyword, recent turns as prompt, never `language`', () => {
  const s = liveSession({ botName: 'Otter', turns: ['Owner: open Cursor', 'Assistant: on it'] })
  const tr = s.session.audio.input.transcription as Record<string, unknown>
  assert.equal(s.session.type, 'transcription')
  assert.equal(tr.model, LIVE_MODEL)
  assert.equal(tr.model, 'gpt-live-transcribe')
  assert.equal(tr.delay, 'low')
  assert.equal(s.session.audio.input.turn_detection, null)
  assert.deepEqual(s.session.audio.input.format, { type: 'audio/pcm', rate: 24000 })
  assert.ok((tr.keywords as string[]).includes('Otter'))
  assert.match(tr.prompt as string, /Owner: open Cursor\nAssistant: on it/)
  assert.equal('language' in tr, false)
  assert.ok((liveSession({ turns: ['x'.repeat(5000)] }).session.audio.input.transcription.prompt as string).length <= 800)
})

test('cleanKeywords: drops <, >, newlines, blanks and duplicates', () => {
  assert.deepEqual(cleanKeywords(['A<b>', 'line\nbreak', '', undefined, 'A b', 'Cursor', 'Cursor']), ['A b', 'line break', 'Cursor'])
})

test('to24k: 16 kHz → 24 kHz keeps endpoints and length ×1.5', () => {
  const b = Buffer.alloc(8); [0, 300, 600, 900].forEach((v, i) => b.writeInt16LE(v, i * 2))
  const o = to24k(b)
  assert.equal(o.length, 12)
  assert.equal(o.readInt16LE(0), 0)
  assert.equal(o.readInt16LE(2), 200)
  assert.equal(to24k(Buffer.alloc(0)).length, 0)
})

function fakeUp() {
  const h: Record<string, ((...a: any[]) => void)[]> = {}
  const sent: any[] = []
  const up = { readyState: 1, send: (s: string) => sent.push(JSON.parse(s)), close: () => h.close?.forEach((f) => f()), on: (ev: string, f: (...a: any[]) => void) => { (h[ev] ??= []).push(f) } }
  return { up, sent, emit: (ev: string, ...a: unknown[]) => h[ev]?.forEach((f) => f(...a)) }
}

test('bridge: auth header target, session first, audio + commit, delta and final matched by item, context re-sends the session', () => {
  const f = fakeUp(); const down: any[] = []
  let url = '', key = ''
  const b = bridge({ send: (s) => down.push(JSON.parse(s)), close: () => {} }, 'sk-test', { botName: 'Otter' }, { connect: (u, k) => { url = u; key = k; return f.up } })
  assert.equal(url, UPSTREAM_URL); assert.equal(key, 'sk-test')
  b.audio(Buffer.alloc(320)) // queued until open
  f.emit('open')
  assert.equal(f.sent[0].type, 'session.update')
  assert.equal(f.sent[1].type, 'input_audio_buffer.append')
  assert.equal(Buffer.from(f.sent[1].audio, 'base64').length, 480)
  assert.deepEqual(down[0], { type: 'ready' })
  b.control({ type: 'commit' })
  assert.equal(f.sent.at(-1).type, 'input_audio_buffer.commit')
  f.emit('message', JSON.stringify({ type: 'input_audio_buffer.committed', item_id: 'i1' }))
  f.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'hel' }))
  f.emit('message', JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: ' hello ' }))
  assert.deepEqual(down[1], { type: 'delta', item: 'i1', text: 'hel' })
  assert.equal(down[2].type, 'final'); assert.equal(down[2].text, 'hello'); assert.equal(typeof down[2].ms, 'number')
  b.control({ type: 'context', turns: ['Owner: hi'] })
  assert.match(f.sent.at(-1).session.audio.input.transcription.prompt, /Owner: hi/)
  b.control({ type: 'clear' })
  assert.equal(f.sent.at(-1).type, 'input_audio_buffer.clear')
})

test('bridge: upstream error tells the renderer to fall back, once, without the key', () => {
  const f = fakeUp(); const down: any[] = []
  bridge({ send: (s) => down.push(JSON.parse(s)), close: () => {} }, 'sk-secret', {}, { connect: () => f.up })
  f.emit('error', new Error('401'))
  f.emit('close')
  assert.equal(down.filter((d) => d.type === 'error').length, 1)
  assert.ok(!JSON.stringify(down).includes('sk-secret'))
})
