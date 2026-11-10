import assert from 'node:assert/strict'
import test from 'node:test'
import { failedAfter } from '../renderer/src/lib/failedChats'

const e = (kind: string, seq: number, agentId = 'a', sessionId = 's') => ({ agentId, sessionId, seq, body: { kind } })

test('failedAfter: newer error sets, newer outcome entries clear, noise and unrelated agents are no-ops (same object)', () => {
  const m = failedAfter({}, e('error', 5))
  assert.deepEqual(m, { a: { sessionId: 's', seq: 5 } })
  assert.equal(failedAfter(m, e('error', 5)), m)
  assert.equal(failedAfter(m, e('notice', 9)), m, 'noise after an error keeps it')
  assert.equal(failedAfter(m, e('thinking', 9)), m)
  assert.equal(failedAfter(m, e('assistant_text', 9, 'b')), m, 'another Bot')
  assert.deepEqual(failedAfter(m, e('user_message', 6)), {})
  assert.deepEqual(failedAfter(m, e('assistant_text', 6)), {})
  const empty = {}
  assert.equal(failedAfter(empty, e('assistant_text', 1)), empty)
  assert.deepEqual(failedAfter(m, e('error', 8, 'a', 's2')), { a: { sessionId: 's2', seq: 8 } }, 'a newer error replaces it')
})

test('failedAfter: an older entry re-published after the error (Transcript.update) keeps it', () => {
  const m = failedAfter({}, e('error', 5))
  for (const k of ['assistant_text', 'tool_call', 'approval', 'user_message']) assert.equal(failedAfter(m, e(k, 3)), m, k)
  assert.equal(failedAfter(m, e('error', 4)), m, 'an older error does not replace it')
  assert.deepEqual(failedAfter(m, e('assistant_text', 6)), {}, 'a newer one still clears')
})
