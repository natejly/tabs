import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { createBargeIn } from './bargein'
import { chunkSentences } from './chunk'
import { holdFor, MIN_HOLD_MS, OPEN_HOLD_MS } from './endpoint'
import { createTalkState, talkReduce } from './machine'
import { createReplyAdapter } from './replies'
import { createSpeechQueue } from './queue'
import { createSegmenter } from './vad'
import { SPOKEN_CODE } from '@boathouse/protocol'
import { parseVoices, preferredSayVoice } from '../../../../main/sayVoice'

test('a reply becomes sentences, and a code block becomes one short phrase', () => {
  const out = chunkSentences('Sure, I can do that for you. Here is the plan.\n\n```ts\nconst a = 1\n```\n\nDone.')
  assert.ok(out.length >= 2 && out.includes(SPOKEN_CODE))
  assert.ok(!out.join(' ').includes('const a'))
})

test('the pause that ends a turn: short after a finished sentence, long when it trails off', () => {
  assert.equal(holdFor({ text: 'What time is it?', maxMs: 700 }), MIN_HOLD_MS)
  assert.equal(holdFor({ text: 'I was thinking that', maxMs: 700 }), OPEN_HOLD_MS)
})

test('speech over our own voice: a quiet echo is ignored, a loud voice cuts it and interrupts a working Bot', () => {
  const s = { ...createTalkState(0), ttsPlaying: true, busy: true }
  assert.deepEqual(talkReduce(s, { type: 'speechStart', level: 0.01, ttsPlaying: true }).actions, [])
  assert.deepEqual(talkReduce(s, { type: 'speechStart', level: 0.2, ttsPlaying: true }).actions.map((a) => a.type), ['stopSpeech', 'interrupt'])
})

test('an utterance is sent; while an approval is on screen it is not, and the call says so once', () => {
  const s = createTalkState(0)
  assert.deepEqual(talkReduce(s, { type: 'utterance', text: ' hello ' }).actions, [{ type: 'send', text: 'hello' }])
  const p = talkReduce(s, { type: 'approvalPending', id: 'a1' })
  assert.deepEqual(p.actions, [{ type: 'say', text: 'I need your OK on screen' }])
  assert.deepEqual(talkReduce(p.state, { type: 'utterance', text: 'yes do it' }).actions, [])
  assert.deepEqual(talkReduce(p.state, { type: 'approvalPending', id: 'a1' }).actions, [])
})

test('barge-in ducks at once, cuts after the confirm time, and ignores the start of each playback', () => {
  const log: string[] = []
  const b = createBargeIn({ duck: () => log.push('duck'), restore: () => log.push('restore'), cut: () => log.push('cut') })
  b.playbackStarted()
  b.frame(0.5, 64); b.frame(0.5, 64) // inside the echo window
  assert.deepEqual(log, [])
  b.frame(0.5, 64); b.frame(0.5, 64); b.frame(0.5, 64)
  assert.deepEqual(log, ['duck', 'cut'])
})

test('the segmenter ends an utterance after silence and drops a click', () => {
  const heard: number[] = []
  let dropped = 0
  const seg = createSegmenter({ sampleRate: 16000, silenceMs: 200, onUtterance: (_p, ms) => heard.push(ms), onDiscard: () => { dropped++ } })
  const frame = (v: number) => new Float32Array(1024).fill(v)
  for (let i = 0; i < 10; i++) seg.push(frame(0.2)) // ~640 ms of voice
  for (let i = 0; i < 6; i++) seg.push(frame(0)) // ~380 ms of silence
  assert.equal(heard.length, 1)
  seg.push(frame(0.2)); for (let i = 0; i < 6; i++) seg.push(frame(0)) // 64 ms: a click
  assert.equal(dropped, 1)
})

test('the reply adapter speaks only the new words of this call, once', () => {
  const a = createReplyAdapter('bot', 5)
  const text = (seq: number, t: string, streaming: boolean): Entry => ({ agentId: 'bot', seq, entryId: 'e1', body: { kind: 'assistant_text', text: t, streaming } } as unknown as Entry)
  assert.equal(a.feed(text(5, 'old reply', false)).delta, '')
  assert.equal(a.feed(text(6, 'Hello', true)).delta, 'Hello')
  const r = a.feed(text(6, 'Hello there.', false))
  assert.deepEqual([r.delta, r.final], [' there.', true])
})

test('the speech queue plays in order and stop() drops what is waiting', async () => {
  const said: string[] = []
  const q = createSpeechQueue({ speak: async (t) => { said.push(t); await new Promise((r) => setTimeout(r, 5)) } })
  q.enqueue('One two three.'); q.enqueue('Four five six.'); q.enqueue('Seven eight nine.')
  q.stop()
  await q.idle()
  assert.ok(said.length <= 1)
})

test('this Mac voice: the list is parsed and the most natural installed voice is chosen', () => {
  const v = parseVoices('Samantha            en_US    # Hello!\nAlex                en_US    # Hi\n')
  assert.deepEqual(v.map((x) => x.name), ['Samantha', 'Alex'])
  assert.equal(preferredSayVoice(['Alex', 'Samantha']), 'Samantha')
  assert.equal(preferredSayVoice(['Alex'], 'Missing'), undefined)
})
