// Audit item "unattended runs get no Auto check on Bot-decides calls" (docs/research/audit-coding-loop-1128.md), now fixed:
// a Bot-decides call that Auto vets on an owner turn (shell, Mac, MCP, writes outside files/canvas) is vetted on routine, Bot-to-Bot and task turns too.
// Allow runs it, deny refuses it, and unsure skips that one step (no card nobody answers, the turn goes on). Skip permissions still waive before any check.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runCall } from './autonomy.helper.js'

// The model stub answers every Auto check with the `autoVerdict` given; what matters is whether it is asked.
const CALL: [string, Record<string, unknown>] = ['box_shell', { command: 'ls' }]
const INITIATORS = ['routine', 'agent', 'task'] as const

test('owner turn: a Bot-decides shell call is classified once, and a deny verdict stops it', async () => {
  const allowed = await runCall(...CALL, { key: true })
  assert.deepEqual([allowed.classified, allowed.go], [1, true])
  const denied = await runCall(...CALL, { key: true, autoVerdict: 'deny' })
  assert.deepEqual([denied.classified, denied.go, denied.ran], [1, false, false], 'a deny verdict from Auto stops the call')
})

for (const initiator of INITIATORS) {
  test(`${initiator} turn: the call is classified, an allow verdict runs it`, async () => {
    const r = await runCall(...CALL, { key: true, initiator })
    assert.equal(r.classified, 1, 'the Auto check ran')
    assert.equal(r.pending, 0)
    assert.equal(r.go, true)
  })

  test(`${initiator} turn: a deny verdict refuses the call`, async () => {
    const r = await runCall(...CALL, { key: true, autoVerdict: 'deny', initiator })
    assert.deepEqual([r.classified, r.go, r.ran], [1, false, false])
  })

  test(`${initiator} turn: an unsure verdict skips the step with no card and the turn finishes`, async () => {
    const r = await runCall(...CALL, { key: true, autoVerdict: 'ask', initiator })
    assert.deepEqual([r.classified, r.go, r.ran, r.pending], [1, false, false, 0])
    assert.equal(r.entries.filter((e) => e.kind === 'approval').length, 0, 'no approval card row at all')
    assert.ok(r.entries.some((e) => e.kind === 'assistant_text' && e.text === 'done'), 'the turn carried on to its final reply')
    const call = r.entries.find((e) => e.kind === 'tool_call' && e.name === CALL[0])
    assert.ok(call && call.kind === 'tool_call' && /Auto check was unsure.*nobody is here to approve.*skipped/s.test(call.output ?? ''), 'the Bot is told the step was skipped')
    assert.ok(r.audit.some((a) => a.kind === 'approval_decided' && a.data.reason === 'auto-unsure-unattended' && a.data.status === 'auto_blocked'), 'audit row for the skipped step')
  })
}

// Skip permissions are decided before the Auto check: a Skip-covered task turn makes no classifier call and runs the call, audited as skipped.
test('task turn with Skip on: no classifier call, the call runs, audited approval_skipped', async () => {
  const r = await runCall(...CALL, { key: true, autoVerdict: 'deny', initiator: 'task', skip: true })
  assert.equal(r.classified, 0, 'Skip waives before any Auto check')
  assert.deepEqual([r.go, r.pending], [true, 0])
  assert.ok(r.audit.some((a) => a.kind === 'approval_skipped'))
})
