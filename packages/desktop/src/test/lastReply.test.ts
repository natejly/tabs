import assert from 'node:assert/strict'
import test from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { replyOf } from '../renderer/src/lib/lastReply'

const at = (entryId: string, text: string): Entry => ({ entryId, body: { kind: 'assistant_text', text, streaming: false } } as unknown as Entry)

test('the floating reply drops an echoed <msg id/> tag, like the transcript does', () => {
  assert.equal(replyOf([at('a', '<msg id="32b0"/> hi')])?.text, 'hi')
})
test('a reply that is only scaffolding shows nothing', () => {
  assert.equal(replyOf([at('a', '<msg id="32b0"/>')]), null)
})
test('a steer acknowledgement is not the latest reply', () => {
  const me = { entryId: 's', body: { kind: 'user_message', text: 'look on ebay' } } as unknown as Entry
  const ack = { entryId: 'k', body: { kind: 'assistant_text', text: 'Got it.', streaming: false, replyTo: 's', ack: true } } as unknown as Entry
  assert.equal(replyOf([at('a', 'Looking.'), me, ack]), null)
  assert.equal(replyOf([at('a', 'Looking.'), me, ack, at('b', 'Found one.')])?.id, 'b')
})
