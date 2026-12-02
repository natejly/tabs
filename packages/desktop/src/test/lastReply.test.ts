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
