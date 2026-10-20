import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@grokbot/protocol'
import { maxUpdatedSeq, mergeEntries } from '../renderer/src/lib/entries'
import { backoffMs, buildEventsUrl, decodeFrame } from '../renderer/src/lib/sse'
import { validateNewRule, validateRules } from '../renderer/src/lib/rules'

const entry = (entryId: string, seq: number, updatedSeq: number, text = ''): Entry => ({
  seq, updatedSeq, entryId, agentId: 'a', sessionId: 's', createdAt: seq,
  body: { kind: 'assistant_text', text, streaming: false },
})

test('mergeEntries keeps highest updatedSeq and orders by seq', () => {
  const a = mergeEntries([], [entry('e2', 2, 5, 'two'), entry('e1', 1, 3, 'one')])
  assert.deepEqual(a.map((e) => e.entryId), ['e1', 'e2'])
  const b = mergeEntries(a, [entry('e2', 2, 9, 'two!'), entry('e1', 1, 1, 'stale')])
  assert.equal((b[1].body as { text: string }).text, 'two!')
  assert.equal((b[0].body as { text: string }).text, 'one')
  assert.equal(maxUpdatedSeq(b), 9)
  assert.equal(mergeEntries(b, [entry('e1', 1, 1)]), b) // no-op returns same reference
})

test('decodeFrame / buildEventsUrl / backoff', () => {
  assert.equal(decodeFrame('entry', '{bad'), null)
  assert.equal(decodeFrame('nope', '{}'), null)
  assert.equal(decodeFrame('task', 'null'), null)
  assert.deepEqual(decodeFrame('agent', '{"id":"x"}'), { channel: 'agent', data: { id: 'x' } } as never)
  const url = buildEventsUrl({ url: 'http://h', token: 't k' }, { agentId: 'a1', since: 42 })
  assert.equal(url, 'http://h/events?token=t+k&agentId=a1&since=42')
  assert.equal(buildEventsUrl({ url: 'http://h', token: 't' }), 'http://h/events?token=t')
  assert.deepEqual([0, 1, 2, 10].map(backoffMs), [1000, 2000, 4000, 15000])
})

test('auto-review rule limits', () => {
  assert.equal(validateNewRule([], '  '), 'Rule cannot be empty')
  assert.match(validateNewRule([], 'x'.repeat(1001))!, /too long/)
  assert.equal(validateNewRule([], 'x'.repeat(1000)), null)
  assert.match(validateNewRule(Array.from({ length: 20 }, (_, i) => `r${i}`), 'new')!, /At most 20/)
  assert.match(validateNewRule(['a'], 'a')!, /already/)
  assert.equal(validateRules(['ok']), null)
  assert.notEqual(validateRules(Array(21).fill('x')), null)
})
