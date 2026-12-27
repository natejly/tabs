import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { redactSecrets } from '../../redact.js'
import { answerFileIds, loggedAnswer } from './answerfiles.js'

describe('answerFileIds', () => {
  it('reads each question\'s file ids and ignores bad JSON', () => {
    assert.deepEqual(answerFileIds(JSON.stringify({ q1: { options: ['o1'], files: ['a', 'a', 'b'] }, q2: { other: 'x' } })), { q1: ['a', 'b'] })
    assert.deepEqual(answerFileIds('nope'), {})
  })
  it('refuses more than 100 files across one set of answers', () => {
    const files = Array.from({ length: 101 }, (_, i) => String(i))
    assert.throws(() => answerFileIds(JSON.stringify({ q1: { other: 'x', files } })), /at most 100/)
  })
})

describe('loggedAnswer', () => {
  const questions = ['Database password', 'Type the api_key', 'The token:', 'Which value?', 'Is "secret" the word?', 'password=']
  const answers = ['20261227', '9876543210123456', '1234567', '20261227 and 20261228', '20261227\nthen the rest', 'correct-horse-battery', 'use password=20261227', 'say "20261227"', 'ends with a quote"', '', 'Yes']
  for (const q of questions) it(`reads as the call's own result does, after: ${q}`, () => {
    for (const a of answers) {
      const result = redactSecrets(`"${q}"="${a}". You can now continue.`), head = `${redactSecrets(`"${q}"`)}="`
      assert.ok(result.startsWith(head), a)
      assert.equal(`${head}${loggedAnswer({}, q, a)}". You can now continue.`, result, a)
    }
  })
})
