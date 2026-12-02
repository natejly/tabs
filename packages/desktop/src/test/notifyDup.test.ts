import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { CODE_ASK_HOLD_MS, CODE_FOLLOWUP_QUIET_MS, dueNotes, isCodeApproval, quietAfterCode } from '../main/logic'

const approval = (open?: { label: string; kind: string; ref: string }) => ({ entryId: 'e1', agentId: 'a', sessionId: 's', body: { kind: 'approval', status: 'pending', approvalId: 'p1', title: 't', summary: 's', ...(open ? { open } : {}) } }) as unknown as Entry

test('only a coding session\'s approval card waits for its coding note', () => {
  assert.equal(isCodeApproval(approval({ label: 'Open session', kind: 'code', ref: 'x' })), true)
  assert.equal(isCodeApproval(approval()), false)
  assert.equal(isCodeApproval(approval({ label: 'Open', kind: 'file', ref: 'x' })), false)
  assert.ok(CODE_ASK_HOLD_MS > 1500, 'longer than the server holds a coding state before announcing it')
})

test('dueNotes: ready ones go now, held ones come back when due', () => {
  const r = dueNotes<{ due?: number; n: number }>([{ n: 1 }, { due: 100, n: 2 }, { due: 900, n: 3 }, { due: 500, n: 4 }], 100)
  assert.deepEqual(r.ready.map((x) => x.n), [1, 2])
  assert.deepEqual(r.later.map((x) => x.n), [3, 4])
  assert.equal(r.nextIn, 400)
  assert.equal(dueNotes<{ due?: number; n: number }>([{ n: 1 }], 5).nextIn, null)
})

test('a Bot saying a coding session\'s outcome right after the coding banner makes no sound', () => {
  assert.equal(quietAfterCode(undefined, 1e9), false)
  assert.equal(quietAfterCode(1e9 - 1000, 1e9), true)
  assert.equal(quietAfterCode(1e9 - CODE_FOLLOWUP_QUIET_MS - 1, 1e9), false)
})
