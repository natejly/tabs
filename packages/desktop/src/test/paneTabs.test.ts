import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codingActive, paneTabs, shownPaneTab, subagentsRunning } from '../renderer/src/lib/paneTabs'

test('activity tabs follow one rule and a missing tab falls back to Details', () => {
  const idle = { dev: false, meeting: false, subagents: false, coding: false }
  assert.deepEqual(paneTabs(idle), ['Details', 'Library', 'Computer', 'Context'])
  assert.deepEqual(paneTabs({ ...idle, meeting: true }), ['Details', 'Meetings', 'Library', 'Computer', 'Context'])
  assert.equal(paneTabs({ ...idle, subagents: true }).includes('Subagents'), true)
  assert.equal(paneTabs({ ...idle, dev: true }).includes('Coding'), false)
  assert.equal(paneTabs({ ...idle, dev: true, coding: true }).includes('Coding'), true)
  assert.deepEqual(paneTabs({ ...idle, dev: true, meeting: true, crew: true }), ['Details'])
  assert.equal(shownPaneTab('Meetings', paneTabs(idle)), 'Details')
  assert.equal(codingActive([{ open: false, status: 'Done' }]), false)
  assert.equal(codingActive([{ open: true, status: null }]), true)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'done' }], 'a'), false)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'running' }], 'a'), true)
  assert.equal(subagentsRunning([{ agentId: 'b', kind: 'subagent', status: 'running' }], 'a'), false)
})
