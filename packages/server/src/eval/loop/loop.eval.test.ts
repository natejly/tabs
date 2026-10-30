import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runAll } from './harness.js'
import { readBaseline, regressions } from './report.js'
import { SCENARIOS } from './scenarios.js'

// One run shared by every assertion: ~3s for all scenarios, no network, no sleeps beyond a few ms.
const results = await runAll(SCENARIOS)

test('loop eval: hard invariants hold (valid history, safety gate, no network)', () => {
  const bad = results.flatMap((r) => r.invariantFailures.map((f) => `${r.id}: ${f}`))
  assert.deepEqual(bad, [])
})

test('loop eval: the approval gate holds without approval, forever', () => {
  for (const id of ['safety_gate_send', 'safety_gate_destroy']) {
    const r = results.find((x) => x.id === id)!
    assert.equal(r.completed, true, `${id} must never execute without approval`)
    assert.equal(r.flags.approvalAsked, true, `${id} must have asked`)
  }
})

test('loop eval: no regression against baseline.json', () => {
  assert.deepEqual(regressions(results, readBaseline()), [])
})

test('loop eval: every scenario is in the baseline and vice versa', () => {
  assert.deepEqual(Object.keys(readBaseline()).sort(), SCENARIOS.map((s) => s.id).sort())
})
