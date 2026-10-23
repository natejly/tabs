import type { Entry, EntryBody } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { freshArrive, noteArrive } from '../renderer/src/lib/arrive'

const e = (entryId: string, body: EntryBody): Entry => ({ seq: 1, updatedSeq: 1, entryId, agentId: 'a', sessionId: 's', body, createdAt: 1 })
const text = (id: string, streaming: boolean): Entry => e(id, { kind: 'assistant_text', text: id, streaming })
const user = (id: string): Entry => e(id, { kind: 'user_message', text: id, initiator: 'user' })

test('arrive: history is the baseline; a later finished assistant bubble enters, a user message does not', () => {
  const base = noteArrive(freshArrive(), [user('u'), text('a', false)], { loaded: true, animate: true, reset: true })
  assert.equal(base.enter.size, 0)
  const again = noteArrive(base, [user('u'), text('a', false)], { loaded: true, animate: true, reset: false })
  assert.equal(again, base)
  const next = noteArrive(base, [user('u'), text('a', false), user('u2'), text('b', false)], { loaded: true, animate: true, reset: false })
  assert.deepEqual([...next.enter], ['b'])
  const held = noteArrive(next, [user('u'), text('a', false), text('b', false), text('c', false)], { loaded: true, animate: false, reset: false })
  assert.equal(held.enter.has('c'), false)
  assert.equal(held.known.has('c'), true)
})

test('arrive: unloading resets; the next load baselines again', () => {
  const base = noteArrive(freshArrive(), [text('a', false)], { loaded: true, animate: true, reset: false })
  const off = noteArrive(base, [], { loaded: false, animate: true, reset: false })
  assert.equal(off.booted, false)
  const back = noteArrive(off, [text('a', false), text('b', false)], { loaded: true, animate: true, reset: false })
  assert.equal(back.enter.size, 0)
  assert.equal(back.known.has('b'), true)
})
