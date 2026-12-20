import test from 'node:test'
import assert from 'node:assert/strict'
import { seekSentence, sentenceStarts, wordStart } from '../renderer/src/lib/readAloudText'

test('sentence starts and seeking', () => {
  const t = 'One two three. Four five six! Seven eight.'
  assert.deepEqual(sentenceStarts(t), [0, 15, 30])
  assert.equal(seekSentence(t, 20, 1), 30)
  assert.equal(seekSentence(t, 40, 1), 40, 'forward at the last sentence stays')
  assert.equal(seekSentence(t, 32, -1), 15, 'back near a sentence start goes to the one before')
  assert.equal(seekSentence(t, 28, -1), 15, 'back inside a sentence goes to its start')
})
test('wordStart finds the start of the word', () => {
  assert.equal(wordStart('hello brave world', 9), 6)
  assert.equal(wordStart('hello', 99), 0)
})
