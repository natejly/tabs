import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanForSpeech, pickEngine, shouldSpeak, type SpeakEvent } from '../renderer/src/lib/speech'
import { clearOwnSend, peekOwnSend, recordOwnSend, setOwnSendClock, takeOwnSend } from '../renderer/src/lib/ownSend'

test('cleanForSpeech strips markdown noise', () => {
  const s = cleanForSpeech('# Title\n\nSee [the docs](https://x.io/a) or https://y.io now.\n\n```ts\nconst a = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![pic](p.png) **Bold** and `code` \u{1F389} done')
  assert.equal(s, "Title. See the docs or link now. there's a code block in the chat. Bold and code done")
})

test('cleanForSpeech truncates at a sentence boundary', () => {
  const long = 'This is a sentence. '.repeat(100)
  const s = cleanForSpeech(long)
  assert.ok(s.endsWith('. and more in the chat'))
  assert.ok(s.length <= 1200 + 25)
  assert.equal(cleanForSpeech('Short one.'), 'Short one.')
})

const ev = (o: Partial<SpeakEvent> = {}): SpeakEvent => ({ agentId: 'a', text: 'hi', streaming: false, initiator: 'user', ...o })
const own = { agentId: 'a', at: 1 }

test('shouldSpeak only for owner turns on the viewed Bot', () => {
  assert.equal(shouldSpeak(own, ev(), 'a', true), true)
  assert.equal(shouldSpeak(own, ev({ initiator: 'routine' }), 'a', true), false)
  assert.equal(shouldSpeak(own, ev({ proactive: { source: 'routine' } }), 'a', true), false)
  assert.equal(shouldSpeak(own, ev({ authorAgentId: 'sub' }), 'a', true), false)
  assert.equal(shouldSpeak(own, ev({ streaming: true }), 'a', true), false)
  assert.equal(shouldSpeak(own, ev(), 'b', true), false)
  assert.equal(shouldSpeak(own, ev({ agentId: 'b' }), 'a', true), false)
  assert.equal(shouldSpeak(own, ev(), 'a', false), false)
  assert.equal(shouldSpeak(null, ev(), 'a', true), false)
})

test('ownSend: record, take once, per-Bot, expires', () => {
  let t = 0
  setOwnSendClock(() => t)
  clearOwnSend()
  recordOwnSend('a')
  assert.equal(takeOwnSend('b'), null)
  assert.equal(peekOwnSend('a')?.agentId, 'a')
  assert.equal(takeOwnSend('a')?.agentId, 'a')
  assert.equal(takeOwnSend('a'), null)
  recordOwnSend('a'); t = 11 * 60_000
  assert.equal(takeOwnSend('a'), null)
})

test('pickEngine falls back to local without a key', () => {
  assert.equal(pickEngine({ engine: 'openai' }, false), 'local')
  assert.equal(pickEngine({ engine: 'openai' }, true), 'openai')
  assert.equal(pickEngine({ engine: 'local' }, true), 'local')
})
