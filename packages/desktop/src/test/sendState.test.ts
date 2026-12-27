import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answeredAfter, clearSend, isQueuedSend, markSend, pendingSendMode, sendChipText } from '../renderer/src/lib/sendState'
import { suggestionText } from '../renderer/src/lib/apps'
import { humanCron } from '../renderer/src/lib/routines'

test('a steered or queued chip shows until the Bot answers', () => {
  assert.equal(pendingSendMode('steered', false), 'steered')
  assert.equal(pendingSendMode('queued', false), 'queued')
  assert.equal(pendingSendMode('queued', true), undefined)
  assert.equal(pendingSendMode(undefined, false), undefined)
  markSend('m1', 'queued')
  clearSend('m1')
  clearSend('m1') // idempotent
})

test('the chip follows what the server did: Not sent beats the reply mode; none before a reply', () => {
  assert.equal(sendChipText({ answered: false }), undefined) // no server answer yet: no guess
  assert.equal(sendChipText({ mode: 'queued', answered: false }), undefined) // queued has no words, only the muted bubble
  assert.equal(sendChipText({ mode: 'steered', answered: false }), 'Steer \u00b7 waiting to be read') // a steer is labelled (overrides the earlier no-label call)
  assert.equal(sendChipText({ mode: 'steered', answered: true }), 'Steer')
  assert.equal(sendChipText({ unsent: true, mode: 'queued', answered: true }), 'Not sent')
})

const bubbles = (flags: (boolean | undefined)[]) => flags.map((queued) => isQueuedSend({ queued }))

test('a queued bubble is muted by its own entry flag only', () => {
  assert.deepEqual(bubbles([undefined, true, undefined]), [false, true, false]) // one queued among normal ones
  assert.deepEqual(bubbles([undefined, true, true, false]), [false, true, true, false]) // two back to back: each its own
  // The Bot's reply to an earlier message changes no entry's flag, so the next queued message stays muted; its own take-up (server clears the flag) un-mutes it.
  assert.deepEqual(bubbles([false, true]), [false, true])
  assert.deepEqual(bubbles([false, false]), [false, false])
  assert.equal(isQueuedSend({ unsent: true, queued: true }), false) // Stop kept it unsent: "Not sent", not muted
})

test('a routine proposal says its schedule in words, not cron', () => {
  assert.equal(humanCron('0 9 * * 1'), 'Mondays at 9:00 AM')
  assert.match(suggestionText({ kind: 'routine', name: 'x', prompt: 'do x', cron: '0 9 * * 1' } as never), /Schedule: Mondays at 9:00 AM/)
  assert.match(suggestionText({ kind: 'routine', name: 'x', prompt: 'do x', cron: '5 4 1 2 *' } as never), /Schedule: 5 4 1 2 \*/)
})

test('a steer acknowledgement is not the Bot answering: the steer still says waiting to be read', () => {
  const s = { entryId: 's', body: { kind: 'user_message' } }
  const ack = { entryId: 'k', body: { kind: 'assistant_text', streaming: false, ack: true } }
  const reply = { entryId: 'r', body: { kind: 'assistant_text', streaming: false } }
  assert.equal(answeredAfter([s, ack], 's'), false)
  assert.equal(sendChipText({ mode: 'steered', answered: answeredAfter([s, ack], 's') }), 'Steer \u00b7 waiting to be read')
  assert.equal(answeredAfter([s, ack, { ...reply, body: { ...reply.body, streaming: true } }], 's'), false)
  assert.equal(answeredAfter([s, ack, reply], 's'), true)
  assert.equal(answeredAfter([reply, s], 's'), false) // a reply before it does not count
  const waiting = { entryId: 's', body: { kind: 'user_message', steering: true } }
  assert.equal(answeredAfter([waiting, reply], 's'), false) // the running turn's own text, posted before it read this one
  assert.equal(answeredAfter([{ ...waiting, body: { ...waiting.body, steering: false } }, reply], 's'), true)
})
