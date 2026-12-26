import test from 'node:test'
import assert from 'node:assert/strict'
import type { Entry } from '@boathouse/protocol'
import { chatOrder, isQueuedEntry } from '../renderer/src/lib/queueOrder'
import { markSentNow, newestSeq, reconcileSentNow, sentNowJustPressed, unmarkSentNow, withSentNow } from '../renderer/src/lib/sentNow'

const um = (id: string, seq: number, body: Record<string, unknown> = {}) => ({ entryId: id, seq, updatedSeq: seq, body: { kind: 'user_message', text: id, ...body } }) as unknown as Entry
const ai = (id: string, seq: number) => ({ entryId: id, seq, updatedSeq: seq, body: { kind: 'assistant_text' } }) as unknown as Entry
const ids = (es: Entry[]) => es.map((e) => e.entryId).join(',')
const shown = (es: Entry[]) => ids(chatOrder(withSentNow(es)))

test('Send now moves that one message up at once; the others stay queued in order', () => {
  const es = [um('a', 1), ai('x', 2), um('q1', 3, { queued: true }), um('q2', 4, { steering: true }), um('q3', 5, { queued: true }), ai('y', 6)]
  assert.equal(shown(es), 'a,x,y,q1,q2,q3')
  assert.equal(markSentNow('q2', newestSeq(es)), true)
  assert.equal(shown(es), 'a,x,y,q2,q1,q3')
  const moved = withSentNow(es).find((e) => e.entryId === 'q2')!
  assert.equal(isQueuedEntry(moved), false) // a normal bubble: no Queued label, no actions
  assert.equal(withSentNow(es).filter((e) => e.entryId === 'q2').length, 1) // one copy, never two
  assert.equal(shown([...es, ai('z', 7)]), 'a,x,y,q2,z,q1,q3') // later output lands under it
  assert.equal(markSentNow('q2', 99), false) // a second press does nothing
  unmarkSentNow('q2')
})

test('a failed send puts it back in the queue at its old place', () => {
  const es = [ai('x', 2), um('q1', 3, { queued: true }), um('q2', 4, { queued: true })]
  markSentNow('q1', newestSeq(es))
  assert.equal(shown(es), 'x,q1,q2')
  assert.equal(isQueuedEntry(withSentNow(es)[1]!), false)
  unmarkSentNow('q1')
  assert.equal(withSentNow(es), es)
  assert.equal(isQueuedEntry(withSentNow(es)[1]!), true)
  assert.equal(markSentNow('q1', 4), true) // and it can be pressed again
  unmarkSentNow('q1')
})

test('the server update replaces the mark: its position wins and the mark is dropped', () => {
  const es = [ai('x', 2), um('q1', 3, { queued: true }), ai('y', 4)]
  markSentNow('q1', 4)
  const stored = [ai('x', 2), um('q1', 3, { queued: false, steering: false, deliveredSeq: 4 }), ai('y', 4), ai('z', 5)]
  assert.equal(shown(stored), 'x,y,q1,z')
  reconcileSentNow(es) // still waiting on the server: kept
  assert.equal(markSentNow('q1', 4), false)
  reconcileSentNow(stored)
  assert.equal(markSentNow('q1', 4), true) // gone
  unmarkSentNow('q1')
})

test('the second click of a double press is ignored: it would land on the next waiting row', () => {
  markSentNow('d1', 1, 1000)
  assert.equal(sentNowJustPressed(1200), true)
  assert.equal(sentNowJustPressed(1600), false)
  unmarkSentNow('d1')
})

test('newestSeq skips sends the server has not stored', () => {
  assert.equal(newestSeq([ai('x', 2), um('p', 3)], (id) => id === 'p'), 2)
  assert.equal(newestSeq([]), 0)
})
