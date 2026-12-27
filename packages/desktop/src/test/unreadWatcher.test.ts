import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { unreadWatcher } from '../renderer/src/lib/entries'

const reply = (agentId: string, seq: number, over: Partial<Entry> = {}): Entry => ({ seq, updatedSeq: seq, entryId: `e${seq}`, agentId, sessionId: 's', createdAt: 1000 + seq, body: { kind: 'assistant_text', text: 'hi', streaming: false }, ...over })

test('a reply in a chat you are not looking at flags it; the open chat never flags', () => {
  const w = unreadWatcher(1000)
  assert.equal(w.flags(reply('a', 1), 'b'), true)
  assert.equal(w.flags(reply('b', 2), 'b'), false)
})

test('a reconnect that resends entries already handled does not re-flag a chat the owner read', () => {
  const w = unreadWatcher(1000)
  assert.equal(w.flags(reply('a', 1), 'b'), true) // owner then opens a, reads it, moves to b
  assert.equal(w.since(), 1)
  assert.equal(w.flags(reply('a', 1), 'b'), false) // stream cut and replayed from the start
  assert.equal(w.flags(reply('a', 2), 'b'), true) // a genuinely new reply still flags
})

test('streaming, held and pre-session entries do not flag', () => {
  const w = unreadWatcher(1000)
  assert.equal(w.flags(reply('a', 1, { body: { kind: 'assistant_text', text: '', streaming: true } }), null), false)
  assert.equal(w.flags(reply('a', 2, { createdAt: 5 }), null), false)
})

test('a steer acknowledgement does not flag: the Bot has not answered yet', () => {
  const w = unreadWatcher(1000)
  assert.equal(w.flags(reply('a', 1, { body: { kind: 'assistant_text', text: 'Got it.', streaming: false, ack: true, replyTo: 's' } }), 'b'), false)
  assert.equal(w.flags(reply('a', 2), 'b'), true)
})
