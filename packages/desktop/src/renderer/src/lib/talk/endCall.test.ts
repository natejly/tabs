import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTalkState, talkReduce } from './machine'
import { END_CALL_QUESTION, hangUpAfterTurn, partingPrefilter, shouldEndCall, strictParting, voiceTurn } from './endCall'

const no = async () => null
const yes = async () => 0.9
const unsure = async () => 0.4

test('parting phrases match; a phrase inside a request, ok, and hold on do not', () => {
  for (const t of ['bye', 'Bye!', 'goodbye', 'hang up', 'end the call', "that's all, bye", 'talk later', 'good night', 'ok bye', 'thanks, goodbye']) {
    assert.equal(partingPrefilter(t), true, t)
    assert.equal(strictParting(t), true, t)
  }
  for (const t of ['say bye to Sam for me', 'ok', 'okay', 'okay thanks', 'hold on', 'what time is it', 'bye for the notes on Sam', '']) {
    assert.equal(partingPrefilter(t), false, t)
    assert.equal(strictParting(t), false, t)
  }
})

test('quick check confirms a loose match; no score falls back to the strict list; a low score stays on the call', async () => {
  let asked = ''
  assert.equal(await shouldEndCall('bye', async (q) => { asked = q; return 0.85 }), true)
  assert.equal(asked, END_CALL_QUESTION)
  assert.equal(await shouldEndCall('bye', unsure), false)
  assert.equal(await shouldEndCall('bye', no), true)
  assert.equal(await shouldEndCall('what time is it', yes), false)
  assert.equal(await shouldEndCall('okay thanks', yes), false)
})

test('the voice agent hangs up on goodbye, "that\'s all", or when it says the conversation is over', () => {
  assert.equal(hangUpAfterTurn({ end: true }, 'what about thursday'), true)
  assert.equal(hangUpAfterTurn({ end: false }, "that's all"), true)
  assert.equal(hangUpAfterTurn({}, 'goodbye'), true)
  assert.equal(hangUpAfterTurn({}, 'what time is it'), false)
})

test('one utterance is one reply: goodbye ends and does not send; anything else sends once', async () => {
  assert.equal(await voiceTurn('goodbye', no), 'end')
  assert.equal(await voiceTurn('what is on today', no), 'send')
  const sent = talkReduce(createTalkState(0), { type: 'utterance', text: 'what is on today' })
  assert.equal(sent.actions.filter((a) => a.type === 'send').length, 1)
  assert.equal(sent.actions.filter((a) => a.type === 'say').length, 0)
  const ended = talkReduce(createTalkState(0), { type: 'end', reason: 'goodbye' })
  assert.equal(ended.actions.filter((a) => a.type === 'send').length, 0)
  assert.equal(ended.actions.filter((a) => a.type === 'end').length, 1)
})
