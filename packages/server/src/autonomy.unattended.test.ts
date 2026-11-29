// Audit item "unattended runs get no Auto check on Bot-decides calls" (docs/research/audit-coding-loop-1128.md): a record of TODAY's behaviour, not a statement of intent.
// On an owner turn loop.ts sets `autoVet` for a Bot-decides call that Auto vets (shell, Mac, MCP, writes outside files/canvas), so the gate classifies it.
// `autoVet` requires source === 'user', so a routine / Bot-to-Bot / task turn takes the 'decide' shortcut and the call runs with no classifier call at all.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runCall } from './autonomy.helper.js'

// The model stub answers every Auto check with the `autoVerdict` given; what matters is whether it is asked.
const CALL: [string, Record<string, unknown>] = ['box_shell', { command: 'ls' }]

test('owner turn: a Bot-decides shell call is classified once, and a deny verdict stops it', async () => {
  const allowed = await runCall(...CALL, { key: true })
  assert.deepEqual([allowed.classified, allowed.go], [1, true])
  const denied = await runCall(...CALL, { key: true, autoVerdict: 'deny' })
  assert.deepEqual([denied.classified, denied.go, denied.ran], [1, false, false], 'a deny verdict from Auto stops the call')
})

for (const initiator of ['routine', 'agent', 'task'] as const) {
  test(`${initiator} turn: the same call is not classified at all, so a deny verdict is never asked for and it runs`, async () => {
    const r = await runCall(...CALL, { key: true, autoVerdict: 'deny', initiator })
    assert.equal(r.classified, 0, 'no Auto check')
    assert.equal(r.pending, 0, 'no card either')
    assert.equal(r.go, true, 'the call went ahead')
  })
}
