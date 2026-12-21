import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SPOKEN_CODE, takeSpoken, toSpeakable, VOICE_PROSE_INSTRUCTION, wantsSpokenReply } from './prose.js'

test('toSpeakable reads markdown as prose', () => {
  const s = toSpeakable('# Title\n\nSee [the docs](https://x.io/a) or https://y.io now.\n\n```ts\nconst a = 1\n```\n\n- apples\n- bananas\n\n> a quote\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![pic](p.png) **Bold** and `code` \u{1F389} done')
  assert.equal(s, `Title. See the docs or link now. ${SPOKEN_CODE} apples and bananas. a quote. Bold and code done`)
})

test('toSpeakable turns a longer list into one sentence and keeps snake_case', () => {
  assert.equal(toSpeakable('1. red\n2. green\n3. blue'), 'red, green, and blue.')
  assert.equal(toSpeakable('- Wash the car before the rain starts at noon today please.\n- Walk the dog.'), 'Wash the car before the rain starts at noon today please. Walk the dog.')
  assert.equal(toSpeakable('use snake_case and *not* this'), 'use snake_case and not this')
  assert.equal(toSpeakable('```\nno close'), SPOKEN_CODE)
})

test('takeSpoken keeps a full answer and only caps a runaway reply', () => {
  const long = 'Sure, I can help with that. The afternoon is open, so you could move the call. Want me to check the rest of the week too? There is also a note from yesterday that I have not read yet, and it might change the plan.'
  assert.equal(takeSpoken(long), long)
  assert.ok(takeSpoken('word '.repeat(400)).split(' ').length <= 160)
  assert.equal(takeSpoken('On it.'), 'On it.')
  assert.equal(takeSpoken('# Hi\n\n- apples\n- bananas'), 'Hi. apples and bananas.')
})
test('the prose instruction is conversational and wantsSpokenReply only matches a request to hear it', () => {
  assert.match(VOICE_PROSE_INSTRUCTION, /voice conversation/)
  assert.match(VOICE_PROSE_INSTRUCTION, /plain prose/)
  assert.equal(wantsSpokenReply('please read that out loud'), true)
  assert.equal(wantsSpokenReply('what time is it'), false)
})

test('speechSpeed maps words per minute to the OpenAI speed, clamped', async () => {
  const { speechSpeed, NATURAL_WPM } = await import('../index.js')
  assert.equal(speechSpeed(NATURAL_WPM), 1.33)
  assert.equal(speechSpeed(1), 0.25)
  assert.equal(speechSpeed(9999), 4)
})
