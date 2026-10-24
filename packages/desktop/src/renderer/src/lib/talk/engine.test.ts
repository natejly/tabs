import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pcmToBase64 } from './pcm'
import { createPipelineEngine, createSpeechToSpeechEngine, resolveHandsFree, selectHandsFree } from './engine'

test('resolveHandsFree: auto follows the key, an explicit choice wins, no key falls back to pipeline', () => {
  assert.equal(resolveHandsFree('auto', true), 's2s')
  assert.equal(resolveHandsFree('auto', false), 'pipeline')
  assert.equal(resolveHandsFree('s2s', true), 's2s')
  assert.equal(resolveHandsFree('pipeline', true), 'pipeline')
  assert.equal(resolveHandsFree('s2s', false), 'pipeline')
  assert.equal(resolveHandsFree('pipeline', false), 'pipeline')
})

test('selectHandsFree returns the engine for the resolved mode', () => {
  const s2s = createSpeechToSpeechEngine({ send: () => {}, onAudio: () => {}, handoff: () => {}, onError: () => {}, stopAudio: () => {} })
  const pipeline = createPipelineEngine({ say: async () => {}, stop: () => {} })
  assert.equal(selectHandsFree('s2s', { s2s: () => s2s, pipeline: () => pipeline }), s2s)
  assert.equal(selectHandsFree('pipeline', { s2s: () => s2s, pipeline: () => pipeline }), pipeline)
})

test('speech-to-speech plays the model audio, and a tool call is handed to the bot once', () => {
  const sent: { type: string }[] = []
  const handed: string[] = []
  let audio = 0
  let stopped = 0
  const lines: [string, string][] = []
  const engine = createSpeechToSpeechEngine({
    send: (j) => sent.push(j as { type: string }),
    onAudio: () => { audio++ },
    handoff: (t) => handed.push(t),
    onError: () => {},
    stopAudio: () => { stopped++ },
  })
  engine.onTranscript((text, who) => lines.push([who, text]))
  engine.handle({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'what is on my calendar' })
  engine.handle({ type: 'response.output_audio.delta', delta: pcmToBase64(new Float32Array([0.25])) })
  engine.handle({ type: 'response.output_audio_transcript.done', transcript: 'One moment.' })
  assert.deepEqual(handed, [])
  assert.equal(audio, 1)
  assert.deepEqual(lines, [['user', 'what is on my calendar'], ['assistant', 'One moment.']])
  engine.handle({ type: 'response.function_call_arguments.done', name: 'calendar', arguments: '{}' })
  engine.handle({ type: 'response.output_item.done', item: { type: 'function_call', name: 'calendar', arguments: '{}' } })
  assert.deepEqual(handed, ['what is on my calendar'])
  assert.equal(sent.filter((s) => s.type === 'response.cancel').length, 1)
  assert.equal(stopped, 1)
  const n = audio
  engine.handle({ type: 'response.output_audio.delta', delta: pcmToBase64(new Float32Array([0.5])) })
  assert.equal(audio, n)
  assert.equal(sent.some((s) => s.type === 'response.create'), false)
})

test('pipeline speak and interrupt use the given speech functions, and the transcript is reported', async () => {
  const said: string[] = []
  let stops = 0
  const lines: string[] = []
  const engine = createPipelineEngine({
    say: async (text) => { said.push(text) },
    stop: () => { stops++ },
  })
  engine.onTranscript((text, who) => lines.push(`${who}:${text}`))
  engine.heard('hello there')
  await engine.speak('On it.')
  engine.interrupt()
  assert.deepEqual(said, ['On it.'])
  assert.equal(stops, 1)
  assert.deepEqual(lines, ['user:hello there'])
})
