import test from 'node:test'
import assert from 'node:assert/strict'
import type { Entry } from '@boathouse/protocol'
import { chatOrder, queuedLast } from '../renderer/src/lib/queueOrder'

const um = (id: string, seq: number, queued?: boolean, deliveredSeq?: number, updatedSeq = seq) => ({ entryId: id, seq, updatedSeq, body: { kind: 'user_message', queued, deliveredSeq } }) as unknown as Entry
const ai = (id: string, seq: number) => ({ entryId: id, seq, updatedSeq: seq, body: { kind: 'assistant_text' } }) as unknown as Entry
const ids = (es: Entry[]) => es.map((e) => e.entryId).join(',')

test('queued messages stay last in send order while output arrives', () => {
  assert.equal(ids(chatOrder([um('a', 1), ai('x', 2), um('q1', 3, true), ai('y', 4), um('q2', 5, true), ai('z', 6)])), 'a,x,y,z,q1,q2')
})
test('a delivered message takes its place at delivery, not at send', () => {
  assert.equal(ids(chatOrder([um('q1', 3, false, 5), ai('y', 4), ai('z', 6)])), 'y,q1,z')
})
test('a reaction after delivery does not move it', () => {
  assert.equal(ids(chatOrder([um('q1', 3, false, 5, 99), ai('y', 4), ai('z', 6)])), 'y,q1,z')
})
test('an old entry without deliveredSeq stays at its seq', () => {
  assert.equal(ids(chatOrder([um('q1', 3, false, undefined, 99), ai('y', 4)])), 'q1,y')
})
test('nothing queued: same array', () => {
  const l = [um('a', 1), ai('x', 2)]
  assert.equal(chatOrder(l), l)
})
test('queuedLast is stable', () => assert.deepEqual(queuedLast([1, 2, 3, 4], (n) => n % 2 === 1), [2, 4, 1, 3]))
test('a steer typed into the running turn stays last until the model reads it', () => {
  const st = { entryId: 's', seq: 3, updatedSeq: 3, body: { kind: 'user_message', steering: true } } as unknown as Entry
  assert.equal(ids(chatOrder([um('a', 1), st, ai('y', 4), ai('z', 6)])), 'a,y,z,s')
  const read = { entryId: 's', seq: 3, updatedSeq: 9, body: { kind: 'user_message', steering: false, deliveredSeq: 5 } } as unknown as Entry
  assert.equal(ids(chatOrder([um('a', 1), read, ai('y', 4), ai('z', 6)])), 'a,y,s,z')
})
