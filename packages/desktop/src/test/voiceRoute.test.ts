import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handsFreeButton } from '../renderer/src/lib/voiceRoute'
import { clearTurns, dictationEngine, enginesFor, markTurn, replyRoute, shouldPlayTts, takeTurn, wantsSpoken } from '../renderer/src/lib/voiceRoute'

const auto = { stt: 'auto' as const, tts: 'auto' as const }

test('engines follow the OpenAI key unless a choice is pinned', () => {
  assert.deepEqual(enginesFor(auto, false), { stt: 'local', tts: 'local' })
  assert.deepEqual(enginesFor(auto, true), { stt: 'openai', tts: 'openai' })
  assert.deepEqual(enginesFor({ stt: 'local', tts: 'auto' }, true), { stt: 'local', tts: 'openai' })
  assert.deepEqual(enginesFor({ stt: 'openai', tts: 'openai' }, false), { stt: 'openai', tts: 'openai' })
  assert.deepEqual(enginesFor({ stt: 'auto', tts: 'local' }, true), { stt: 'openai', tts: 'local' })
})

test('dictation falls back only while the choice is still auto', () => {
  assert.equal(dictationEngine('auto', false, true), 'local')
  assert.equal(dictationEngine('auto', false, false), null)
  assert.equal(dictationEngine('auto', true, false), 'openai')
  assert.equal(dictationEngine('local', true, false), 'local')
  assert.equal(dictationEngine('openai', false, true), 'openai')
})

test('push-to-talk and the wake word are spoken and written; typing is text unless asked', () => {
  for (const origin of ['ptt', 'wake', 'handsfree'] as const) {
    assert.deepEqual(replyRoute(origin, 'what time is it'), { text: true, speak: true })
  }
  assert.deepEqual(replyRoute('typed', 'what time is it'), { text: true, speak: false })
  assert.equal(wantsSpoken('please say it'), true)
  assert.equal(wantsSpoken('read that out loud'), true)
  assert.deepEqual(replyRoute('typed', 'read that out loud'), { text: true, speak: true })
  assert.equal(shouldPlayTts('ptt', 'hi', false), true)
  assert.equal(shouldPlayTts('wake', 'hi', false), true)
  assert.equal(shouldPlayTts('typed', 'hi', false), false)
  assert.equal(shouldPlayTts('typed', 'say it', false), true)
  assert.equal(shouldPlayTts('ptt', 'hi', true), false)
  assert.equal(shouldPlayTts('handsfree', 'hi', true), false)
})

test('hands-free button state', () => {
  const off = handsFreeButton(false)
  const on = handsFreeButton(true)
  assert.equal(off.pressed, false)
  assert.equal(off.live, false)
  assert.equal(off.label, 'Hands-free voice')
  assert.equal(on.pressed, true)
  assert.equal(on.live, true)
  assert.match(on.label, /Turn off/)
})

test('a turn remembers why it should be spoken, once', () => {
  clearTurns()
  markTurn('a', 'ptt', 'hello')
  assert.deepEqual(takeTurn('a'), { origin: 'ptt', text: 'hello' })
  assert.equal(takeTurn('a'), null)
})
