import type { Entry } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { on, reportChatError } from '../renderer/src/lib/bus'
import { answerText, quoteOf, showsQuote } from '../renderer/src/lib/replies'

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

test('answerText: drops the card-answer prefix, leaves other text alone', () => {
  assert.equal(answerText('[Answered "Which tools?"] Gmail, Other: x'), 'Gmail, Other: x')
  assert.equal(answerText('plain [Answered "x"] y'), 'plain [Answered "x"] y')
})

test('showsQuote: only out of order replies or quotes of a Bot message', () => {
  const es = [u('1'), a('a1', false, '1'), u('2'), a('a2', false, '2'), a('a3', false, '2'), a('a5', false, '1'), a('a4', false, 'a1')]
  assert.equal(showsQuote(es, 'a1', '1'), false) // in order
  assert.equal(showsQuote(es, 'a2', '2'), false)
  assert.equal(showsQuote(es, 'a3', '2'), false) // a second bubble of the same answer
  assert.equal(showsQuote(es, 'a5', '1'), false) // 1 already has an answer: once per target
  assert.equal(showsQuote(es, 'a4', 'a1'), true) // quoting a Bot message
  assert.equal(showsQuote(es, 'a1', 'gone'), false) // target not loaded
  assert.equal(showsQuote(es, 'a1', undefined), false)
})

test('showsQuote: interleaved replies to two messages', () => {
  const es = [u('1'), u('2'), a('x', false, '1'), a('y', false, '2')]
  assert.equal(showsQuote(es, 'x', '1'), true)
  assert.equal(showsQuote(es, 'y', '2'), false)
})

test('showsQuote: steered, queued and parallel turns', () => {
  const steered = [u('1'), u('2'), a('x', false, '1'), a('y', false, '1')]
  assert.equal(showsQuote(steered, 'x', '1'), false)
  assert.equal(showsQuote(steered, 'y', '1'), false)
  const queued = [u('1'), u('2'), a('x', false, '1'), a('y', false, '2')]
  assert.equal(showsQuote(queued, 'x', '1'), true)
  assert.equal(showsQuote(queued, 'y', '2'), false)
  const parallel = [u('1'), u('2'), a('y', false, '2'), a('x', false, '1')]
  assert.equal(showsQuote(parallel, 'x', '1'), true)
  assert.equal(showsQuote(parallel, 'y', '2'), false)
})

test('showsQuote: shown once, and not at all when the owner reply bubble already quotes it', () => {
  const once = [u('1'), u('2'), a('x', false, '1'), a('y', false, '1'), a('z', false, '2')]
  assert.equal(showsQuote(once, 'x', '1'), true)
  assert.equal(showsQuote(once, 'y', '1'), false)
  const r = { entryId: 'r', body: { kind: 'user_message', text: 'fill it', initiator: 'user', replyTo: '1' } } as unknown as Entry
  const owned = [u('1'), r, a('x', false, '1'), a('w', false, 'r'), a('y', false, '1')]
  assert.equal(showsQuote(owned, 'x', '1'), false)
  assert.equal(showsQuote(owned, 'y', '1'), false)
})

test('showsQuote: a steer acknowledgement answers nothing, so it neither shows a quote nor makes another reply look out of order', () => {
  const ack = (id: string, to: string) => ({ entryId: id, body: { kind: 'assistant_text', text: 'Got it.', streaming: false, replyTo: to, ack: true } }) as unknown as Entry
  const steered = [u('1'), u('2'), ack('k', '2'), a('x', false, '1')]
  assert.equal(showsQuote(steered, 'x', '1'), false) // the steered turn still answers 1, in order
  const late = [u('1'), u('2'), u('3'), ack('k', '2'), a('z', false, '3'), a('y', false, '2')]
  assert.equal(showsQuote(late, 'y', '2'), true) // out of order: its own acknowledgement was not the first answer to it
  const two = [u('1'), u('2'), ack('k2', '2'), ack('k1', '1')]
  assert.equal(showsQuote(two, 'k1', '1'), false)
})
