import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { buildRows } from './model'

test('a paused queue stays marked as waiting after the session stops running', () => {
  const events = [{ kind: 'status', state: 'running' }, { kind: 'note', text: 'Owner (queued): later', from: 'owner' }, { kind: 'status', state: 'idle' }].map((e, i) => ({ seq: i + 1, at: i, ...e })) as unknown as CodeEvent[]
  const queued = (paused: boolean) => buildRows(events, { paused }).some((r) => r.kind === 'owner' && r.queued)
  assert.equal(queued(true), true)
  assert.equal(queued(false), false)
})
