import type { Entry } from '@grokbot/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quoteOf, stoppable } from '../renderer/src/lib/replies'

const a = (entryId: string, streaming: boolean, replyTo?: string) => ({ entryId, body: { kind: 'assistant_text', text: 'hi\n  there '.repeat(30), streaming, replyTo } }) as unknown as Entry
const u = (entryId: string) => ({ entryId, body: { kind: 'user_message', text: 'hello', initiator: 'user' } }) as unknown as Entry

test('quoteOf: one clipped line, nothing when missing', () => {
  assert.equal(quoteOf([u('1')], '1'), 'hello')
  assert.ok(quoteOf([a('2', false)], '2')!.length <= 120)
  assert.equal(quoteOf([u('1')], '9'), undefined)
})

test('stoppable: only 2+ live turns with different replyTo', () => {
  assert.deepEqual([...stoppable([a('x', true, '1')])], [])
  assert.deepEqual([...stoppable([a('x', true, '1'), a('y', true, '1')])], [])
  assert.deepEqual([...stoppable([a('x', true, '1'), a('y', true, '2'), a('z', false, '3')])].sort(), ['x', 'y'])
})
