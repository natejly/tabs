import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxExists, subagentsRunning } from '../renderer/src/lib/stagePanes'

test('subagentsRunning: only this Bot, only running', () => {
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'done' }], 'a'), false)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'running' }], 'a'), true)
  assert.equal(subagentsRunning([{ agentId: 'b', kind: 'subagent', status: 'running' }], 'a'), false)
})

test('a computer exists only once its box is created', () => {
  assert.deepEqual(['running', 'stopped', 'absent', 'unavailable', undefined].map(boxExists), [true, true, false, false, false])
})
