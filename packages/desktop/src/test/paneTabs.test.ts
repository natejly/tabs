import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codingActive, paneTabs, shownPaneTab, subagentsRunning } from '../renderer/src/lib/paneTabs'

test('activity tabs follow one rule and a missing tab falls back to Details', () => {
  const idle = { tweaker: false, meeting: false, subagents: false, coding: false }
  assert.deepEqual(paneTabs(idle), ['Details', 'Library', 'Context'])
  assert.deepEqual(paneTabs({ ...idle, meeting: true }), ['Details', 'Meetings', 'Library', 'Context'])
  assert.equal(paneTabs({ ...idle, subagents: true }).includes('Subagents'), true)
  assert.equal(paneTabs({ ...idle, tweaker: true }).includes('Coding'), false)
  assert.equal(paneTabs({ ...idle, tweaker: true, coding: true }).includes('Coding'), true)
  assert.equal(shownPaneTab('Meetings', paneTabs(idle)), 'Details')
  assert.equal(codingActive([{ open: false, status: 'Done' }]), false)
  assert.equal(codingActive([{ open: true, status: null }]), true)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'done' }], 'a'), false)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'running' }], 'a'), true)
  assert.equal(subagentsRunning([{ agentId: 'b', kind: 'subagent', status: 'running' }], 'a'), false)
})
