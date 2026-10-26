import assert from 'node:assert/strict'
import { test } from 'node:test'
import { takeSpoken } from '@boathouse/protocol'
import { createSentenceChunker } from '../renderer/src/lib/talk/chunk'

// Mirrors TalkProvider speakDelta: takeSpoken drops trailing space, so the feed re-adds it.
const run = (fix: boolean) => {
  const ch = createSentenceChunker()
  let raw = '', sent = ''
  for (const [i, d] of ['Sure, ', 'checking ', 'that. '].entries()) {
    raw += d
    const allow = takeSpoken(raw)
    let extra = allow.startsWith(sent) ? allow.slice(sent.length) : ''
    if (fix && extra && /\s$/.test(raw)) extra += ' '
    sent = allow
    const out = ch.push(extra)
    if (out.length) return { i, out: out.map((s) => s.replace(/\s+/g, ' ')) } // the queue's clean() collapses spaces
  }
  return null
}

test('speakDelta: a short ack closes on its own delta, not on the next token', () => {
  assert.equal(run(false), null)
  assert.deepEqual(run(true), { i: 2, out: ['Sure, checking that.'] })
})
