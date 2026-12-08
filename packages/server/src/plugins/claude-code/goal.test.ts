import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endGoal, syncGoal } from './goal.js'
import type { Rec } from './store.js'

type G = Pick<Rec, 'goal' | 'lastGoal'>

test('an engine report confirms a pending goal; null afterwards is "met" and keeps it as lastGoal', () => {
  const s: G = { goal: { text: 'x', native: true, setAt: 1, by: 'owner', status: 'pending' } }
  assert.equal(syncGoal(s, null), false, 'null for a goal not read yet is about the one before')
  assert.equal(s.goal?.status, 'pending')
  syncGoal(s, { condition: 'x', iterations: 2, last_reason: 'tests fail' })
  assert.deepEqual([s.goal?.status, s.goal?.iterations, s.goal?.by], ['active', 2, 'owner'])
  assert.equal(syncGoal(s, null), true)
  assert.equal(s.goal, undefined)
  assert.deepEqual([s.lastGoal?.status, s.lastGoal?.text, typeof s.lastGoal?.endedAt], ['met', 'x', 'number'])
})

test('clearing keeps the goal as lastGoal "cleared"; a new goal drops it', () => {
  const s: G = { goal: { text: 'y', native: false, setAt: 1, status: 'active' } }
  endGoal(s, 'cleared')
  assert.equal(s.lastGoal?.status, 'cleared')
  syncGoal(s, { condition: 'z', iterations: 0 })
  assert.equal(s.lastGoal, undefined)
})
