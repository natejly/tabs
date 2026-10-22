import type { Entry } from '@grokbot/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { on, reportChatError } from '../renderer/src/lib/bus'
import { answerText, quoteOf, stoppable } from '../renderer/src/lib/replies'

const a = (entryId: string, streaming: boolean, replyTo?: string) => ({ entryId, body: { kind: 'assistant_text', text: 'hi\n  there '.repeat(30), streaming, replyTo } }) as unknown as Entry
const u = (entryId: string) => ({ entryId, body: { kind: 'user_message', text: 'hello', initiator: 'user' } }) as unknown as Entry

test('quoteOf: one clipped line, nothing when missing', () => {
  assert.equal(quoteOf([u('1')], '1'), 'hello')
  assert.ok(quoteOf([a('2', false)], '2')!.length <= 120)
  assert.equal(quoteOf([u('1')], '9'), undefined)
})

test('quoteOf: a question card is quoted by its title', () => {
  const card = { entryId: 'c', body: { kind: 'widget', pluginId: 'core', type: 'core.choice', data: { title: 'Which\n day?', options: [] }, fallback: '', state: 'done' } } as unknown as Entry
  assert.equal(quoteOf([card], 'c'), 'Which day?')
  assert.equal(quoteOf([{ ...card, body: { ...card.body, data: null } } as Entry], 'c'), undefined)
})

test('reportChatError: reaches chat-error listeners as agentId + message', () => {
  const got: unknown[] = []
  const off = on('chat-error', (d) => got.push(d))
  reportChatError('a1', new Error('boom'))
  reportChatError('a1', 'plain')
  off()
  assert.deepEqual(got, [{ agentId: 'a1', message: 'boom' }, { agentId: 'a1', message: 'plain' }])
})

test('stoppable: only 2+ live turns with different replyTo', () => {
  assert.deepEqual([...stoppable([a('x', true, '1')])], [])
  assert.deepEqual([...stoppable([a('x', true, '1'), a('y', true, '1')])], [])
  assert.deepEqual([...stoppable([a('x', true, '1'), a('y', true, '2'), a('z', false, '3')])].sort(), ['x', 'y'])
})

test('answerText: drops the card-answer prefix, leaves other text alone', () => {
  assert.equal(answerText('[Answered "Which tools?"] Gmail, Other: x'), 'Gmail, Other: x')
  assert.equal(answerText('plain [Answered "x"] y'), 'plain [Answered "x"] y')
})
