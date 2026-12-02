import type { Entry } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { afterFreshDivider } from '../renderer/src/lib/entries'
test('afterFreshDivider: cuts at the newest fresh divider, keeps it, leaves a chat without one alone', () => {
  const m = (n: number): Entry => ({ seq: n, updatedSeq: n, entryId: `x${n}`, agentId: 'a', sessionId: 's', body: { kind: 'user_message', text: `m${n}`, initiator: 'user' } as never, createdAt: n })
  const d = (n: number): Entry => ({ ...m(n), body: { kind: 'notice', fresh: true, text: 'New topic' } as never })
  assert.deepEqual(afterFreshDivider([m(1), m(2)]), { entries: [m(1), m(2)], seq: 0 })
  assert.deepEqual(afterFreshDivider([m(1), d(2), m(3), d(4), m(5)]), { entries: [d(4), m(5)], seq: 4 })
  assert.deepEqual(afterFreshDivider([]), { entries: [], seq: 0 })
})
