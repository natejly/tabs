import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRealtimeLink } from '../renderer/src/lib/talk/realtime'
import { base64ToPcm, pcmToBase64 } from '../renderer/src/lib/talk/pcm'

function make() {
  const sent: any[] = [], log: string[] = [], audio: Float32Array[] = []
  const link = createRealtimeLink({
    send: (j) => sent.push(j), onSpeechStart: () => log.push('start'), onPartial: (t) => log.push('p:' + t), onFinal: (t) => log.push('f:' + t),
    onAudio: (p) => audio.push(p), onSpeakDone: () => log.push('done'), onError: (m, f) => log.push((f ? 'E:' : 'e:') + m),
  })
  return { link, sent, log, audio }
}

test('realtime: events translate', () => {
  const { link, log, audio } = make()
  const b64 = pcmToBase64(new Float32Array([0, 0.5, -0.5]))
  link.handle({ type: 'input_audio_buffer.speech_started' })
  link.handle({ type: 'conversation.item.input_audio_transcription.completed', transcript: ' hi there ' })
  link.handle({ type: 'response.output_audio.delta', delta: b64 })
  link.handle({ type: 'response.audio.delta', delta: b64 })
  link.handle({ type: 'error', error: { message: 'boom' } })
  link.handle({ type: 'error', error: { code: 'response_cancel_not_active', message: 'ignored' } })
  link.handle({ type: 'relay.error', message: 'down' })
  link.handle(null)
  assert.deepEqual(log, ['start', 'f:hi there', 'e:boom', 'E:down'])
  assert.equal(audio.length, 2)
  assert.ok(Math.abs(audio[0]![1]! - 0.5) < 1e-3 && Math.abs(audio[1]![2]! + 0.5) < 1e-3)
})

test('realtime: appendAudio encodes pcm16 base64', () => {
  const { link, sent } = make()
  link.appendAudio(new Float32Array([0, 1, -1]))
  const b = Buffer.from(sent[0].audio, 'base64')
  assert.equal(sent[0].type, 'input_audio_buffer.append')
  assert.deepEqual([b.readInt16LE(0), b.readInt16LE(2), b.readInt16LE(4)], [0, 32767, -32768])
  assert.deepEqual([...base64ToPcm(sent[0].audio)].map((x) => Math.round(x)), [0, 1, -1])
})

test('realtime: speak resolves on response.done; cancel resolves and swallows the cancelled done', async () => {
  const { link, sent, log, audio } = make()
  const p1 = link.speak('hello')
  assert.deepEqual(sent[0], { type: 'speak', text: 'hello' })
  link.handle({ type: 'response.done' })
  await p1
  assert.deepEqual(log, ['done'])
  const p2 = link.speak('again')
  link.cancel()
  await p2
  assert.deepEqual(sent.at(-1), { type: 'response.cancel' })
  link.handle({ type: 'response.output_audio.delta', delta: pcmToBase64(new Float32Array([0.1])) })
  link.handle({ type: 'response.done' }) // the cancelled one
  assert.equal(audio.length, 0)
  const p3 = link.speak('next')
  link.handle({ type: 'response.done' })
  await p3
  assert.deepEqual(log, ['done', 'done'])
  link.cancel() // nothing pending: no cancel sent
  assert.equal(sent.filter((s) => s.type === 'response.cancel').length, 1)
})
