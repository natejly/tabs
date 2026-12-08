import test from 'node:test'
import assert from 'node:assert/strict'
import type { Entry } from '@boathouse/protocol'
import { addPending, dropPending, failPending, pendingOf, reconcilePending, retryPending, withPending } from '../renderer/src/lib/pendingSends'
import { chatOrder } from '../renderer/src/lib/queueOrder'
import { isQueuedSend, isWaitingSend } from '../renderer/src/lib/sendState'

const stored = (id: string, seq: number, body: Record<string, unknown> = { kind: 'assistant_text', text: 'x' }) => ({ entryId: id, seq, updatedSeq: seq, agentId: 'a', sessionId: 's', createdAt: 0, body }) as unknown as Entry
const ids = (es: Entry[]) => es.map((e) => e.entryId).join(',')
const all = () => withPending([], [pendingOf('m1'), pendingOf('m2')].filter((p) => !!p), 'a', 's')

test('a send shows at once as the newest entry, before the server has it', () => {
  addPending({ id: 'm1', agentId: 'a', text: 'hello', queued: false })
  const es = withPending([stored('x', 4)], [pendingOf('m1')!], 'a', 's')
  assert.equal(ids(es), 'x,m1')
  const b = es[1]!.body as { kind: string; text: string; initiator: string; queued?: boolean }
  assert.deepEqual([b.kind, b.text, b.initiator, b.queued, es[1]!.sessionId, es[1]!.seq], ['user_message', 'hello', 'user', undefined, 's', 5])
  assert.equal(ids(withPending([stored('x', 4)], [pendingOf('m1')!], 'other-bot', 's')), 'x') // another chat does not show it
  dropPending('m1')
})

test('the server copy (same id) replaces it: no duplicate, same place, and the pending one is dropped', () => {
  addPending({ id: 'm1', agentId: 'a', text: 'hello', queued: true })
  const echoed = [stored('x', 4), stored('m1', 5, { kind: 'user_message', text: 'hello', initiator: 'user', steering: true })]
  assert.equal(ids(withPending(echoed, [pendingOf('m1')!], 'a', 's')), 'x,m1')
  reconcilePending(echoed)
  assert.equal(pendingOf('m1'), undefined)
})

test('sent while the Bot is busy: muted as queued, and queued sends keep send order behind live output', () => {
  addPending({ id: 'm1', agentId: 'a', text: 'one', queued: true })
  addPending({ id: 'm2', agentId: 'a', text: 'two', queued: true })
  const es = chatOrder(withPending([stored('x', 1)], [pendingOf('m1')!, pendingOf('m2')!], 'a', 's'))
  assert.equal(ids(es), 'x,m1,m2')
  assert.equal((es[1]!.body as { queued?: boolean }).queued, true)
  dropPending('m1'); dropPending('m2')
})

test('a failed send keeps its bubble (not muted) until Retry or Edit; Retry clears the failure', () => {
  addPending({ id: 'm1', agentId: 'a', text: 'one', queued: true })
  failPending('m1', 'Could not reach Tabs')
  assert.equal(pendingOf('m1')!.failed, 'Could not reach Tabs')
  assert.equal((all()[0]!.body as { queued?: boolean }).queued, undefined) // failed: not shown as queued
  reconcilePending([stored('x', 1)])
  assert.ok(pendingOf('m1'), 'a failed send the server never stored stays')
  retryPending('m1', false)
  assert.deepEqual([pendingOf('m1')!.failed, pendingOf('m1')!.queued], [undefined, false])
  failPending('m1', 'again')
  reconcilePending([stored('m1', 2, { kind: 'user_message', text: 'one', initiator: 'user' })]) // the request had landed after all: the stored copy wins
  assert.equal(pendingOf('m1'), undefined)
})

test('isWaitingSend: queued, steering (not read yet) or a busy-time pending send; never unsent or failed', () => {
  assert.equal(isWaitingSend({ queued: true }), true)
  assert.equal(isWaitingSend({ steering: true }), true)
  assert.equal(isWaitingSend({ pending: true }), true)
  assert.equal(isWaitingSend({}), false)
  assert.equal(isWaitingSend({ steering: false, queued: false }), false) // the Bot took it up: a normal bubble
  assert.equal(isWaitingSend({ unsent: true, queued: true }), false)
  assert.equal(isWaitingSend({ failed: true, pending: true }), false)
  assert.equal(isQueuedSend({ steering: true } as never), false) // Send now / Don't send stay for messages the server holds in the queue
})
