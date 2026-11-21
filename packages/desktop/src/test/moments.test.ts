import type { Entry, EntryBody } from '@boathouse/protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trackInputMode } from '../renderer/src/lib/inputMode'
import { createMoments, RUN_MIN_MS, type MomentDetail } from '../renderer/src/lib/moments'

const e = (entryId: string, body: EntryBody, createdAt = 100): Entry => ({ seq: 1, updatedSeq: 1, entryId, agentId: 'a', sessionId: 's', body, createdAt })
const user = (id: string, at?: number) => e(id, { kind: 'user_message', text: id, initiator: 'user' }, at)
const approval = (id: string, status: 'pending' | 'approved') => e(id, { kind: 'approval', approvalId: id, toolUseId: id, surface: 'outbound', title: 't', summary: 's', detail: 'd', status } as EntryBody)

test('moments: live sends and new pending approvals fire once; history and resolved cards do not', () => {
  const got: MomentDetail[] = []
  const m = createMoments(100, (d) => got.push(d))
  m.entry(user('old', 50)); m.entry(user('u1')); m.entry(user('u1')); m.entry(approval('p1', 'pending')); m.entry(approval('p1', 'pending')); m.entry(approval('p2', 'approved'))
  assert.deepEqual(got.map((d) => d.kind), ['sent', 'approval'])
})

test('moments: run-done only after a long run that ends idle', () => {
  const got: MomentDetail[] = []
  const m = createMoments(0, (d) => got.push(d))
  m.agent({ id: 'a', status: 'idle' }, 0)
  m.agent({ id: 'a', status: 'working' }, 1000); m.agent({ id: 'a', status: 'waiting' }, 5000); m.agent({ id: 'a', status: 'idle' }, 1000 + RUN_MIN_MS - 1)
  assert.equal(got.length, 0)
  m.agent({ id: 'a', status: 'thinking' }, 100_000); m.agent({ id: 'a', status: 'idle' }, 100_000 + RUN_MIN_MS)
  assert.deepEqual(got, [{ kind: 'run-done', agentId: 'a', ms: RUN_MIN_MS }])
})

test('input mode: keydown flips to key, pointerdown back; stop detaches', () => {
  const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement
  const fns: Record<string, () => void> = {}
  const target = { addEventListener: (t: string, f: () => void) => { fns[t] = f }, removeEventListener: (t: string) => { delete fns[t] } } as unknown as Window
  const stop = trackInputMode(root, target)
  assert.equal(root.dataset.input, 'pointer')
  fns.keydown!(); assert.equal(root.dataset.input, 'key')
  fns.pointerdown!(); assert.equal(root.dataset.input, 'pointer')
  stop(); assert.equal(Object.keys(fns).length, 0)
})
