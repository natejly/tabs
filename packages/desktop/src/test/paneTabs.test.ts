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
  assert.deepEqual(paneTabs({ ...idle, coding: true }), ['Details', 'Library', 'Coding', 'Computer', 'Context']) // Coding sits right of Library
  assert.deepEqual(paneTabs({ ...idle, dev: true, meeting: true, crew: true }), ['Details'])
  assert.equal(shownPaneTab('Meetings', paneTabs(idle)), 'Details')
  const DAY = 86_400_000
  const now = 100 * DAY
  assert.equal(codingActive([], now), false) // a Bot that never coded keeps the quiet pane
  assert.equal(codingActive([{ open: true, status: null, at: 1 }], now), true)
  assert.equal(codingActive([{ open: false, status: 'Done', at: now - DAY }], now), true) // finished yesterday: still reachable
  assert.equal(codingActive([{ open: false, status: 'Failed', at: now - 2 * DAY }], now), true)
  assert.equal(codingActive([{ open: false, status: 'Done', at: now - 30 * DAY }], now), false) // long gone: quiet again
  assert.equal(codingActive([{ open: false, status: null, at: now - 30 * DAY, interrupted: true }], now), true) // cut by a restart and still resumable: the notice says to Resume in the Coding tab
  assert.equal(codingActive([{ open: false, status: 'Done', at: now - 30 * DAY, interrupted: false }], now), false)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'done' }], 'a'), false)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'running' }], 'a'), true)
  assert.equal(subagentsRunning([{ agentId: 'b', kind: 'subagent', status: 'running' }], 'a'), false)
})
