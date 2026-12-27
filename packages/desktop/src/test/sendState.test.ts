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

type Flags = { steering?: boolean; read?: boolean; unsent?: boolean }
const label = (body: Flags, after: { kind: string; streaming?: boolean; ack?: boolean }[] = []) =>
  sendChipText({ mode: 'steered', ...body, answered: answeredAfter([{ entryId: 's', body: { kind: 'user_message', ...body } }, ...after.map((b, i) => ({ entryId: `r${i}`, body: b }))], 's') })
const WAITING = 'Steer \u00b7 waiting to be read'
const ack = { kind: 'assistant_text', streaming: false, ack: true }
const reply = { kind: 'assistant_text', streaming: false }

test('a steer says waiting to be read until the server says the model read it, not until the Bot replies', () => {
  assert.equal(label({ steering: true }), WAITING)
  assert.equal(label({ steering: true }, [ack]), WAITING) // an acknowledgement is not the Bot reading it
  assert.equal(label({ steering: true }, [reply]), WAITING) // the running turn's own text, about something else
  // read, and the Bot is in its next long tool: nothing has been answered yet, and the label must not still say it waits
  assert.equal(label({ steering: false, read: true }), 'Steer')
  assert.equal(label({ steering: false, read: true }, [ack]), 'Steer')
  // Send now: a normal bubble at once, read a moment later
  assert.equal(label({ steering: false }), WAITING)
  assert.equal(label({ steering: false }, [ack]), WAITING)
  assert.equal(label({ steering: false, unsent: true }), 'Not sent')
})

test('a server that does not say read: the first finished reply after the steer stands in for it, an acknowledgement does not', () => {
  assert.equal(label({ steering: false }, [ack, { ...reply, streaming: true }]), WAITING)
  assert.equal(label({ steering: false }, [ack, reply]), 'Steer')
  const s = { entryId: 's', body: { kind: 'user_message' } }
  assert.equal(answeredAfter([{ entryId: 'r', body: reply }, s], 's'), false) // a reply before it does not count
})
