import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PANE_TABS, boxExists, paneTabs, shownPaneTab, subagentsRunning } from '../renderer/src/lib/paneTabs'

test('activity tabs follow one rule and a missing tab falls back to Details', () => {
  const idle = { dev: false, meeting: false, subagents: false, computer: true }
  assert.deepEqual(paneTabs(idle), ['Details', 'Library', 'Computer'])
  assert.deepEqual(paneTabs({ ...idle, dev: true }), ['Details', 'Library', 'Computer', 'Context'])
  assert.deepEqual(paneTabs({ ...idle, computer: false }), ['Details', 'Library'])
  assert.deepEqual(paneTabs({ ...idle, meeting: true }), ['Details', 'Meetings', 'Library', 'Computer'])
  assert.equal(paneTabs({ ...idle, subagents: true }).includes('Subagents'), true)
  assert.deepEqual(paneTabs({ ...idle, dev: true, meeting: true, crew: true }), ['Details', 'Library'])
  assert.equal(shownPaneTab('Meetings', paneTabs(idle)), 'Details')
  assert.equal(shownPaneTab('Context', paneTabs(idle)), 'Details') // Dev mode turned off
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'done' }], 'a'), false)
  assert.equal(subagentsRunning([{ agentId: 'a', kind: 'subagent', status: 'running' }], 'a'), true)
  assert.equal(subagentsRunning([{ agentId: 'b', kind: 'subagent', status: 'running' }], 'a'), false)
})

test('there is no Coding tab: a coding task is a card in the chat, and an old stored tab choice falls back to Details', () => {
  assert.equal((PANE_TABS as readonly string[]).includes('Coding'), false)
  for (const dev of [false, true]) assert.equal((paneTabs({ dev, meeting: true, subagents: true, computer: true }) as string[]).includes('Coding'), false)
  assert.equal(shownPaneTab('Coding', paneTabs({ dev: true, meeting: true, subagents: true, computer: true })), 'Details')
})

test('a computer exists only once its box is created', () => {
  assert.deepEqual(['running', 'stopped', 'absent', 'unavailable', undefined].map(boxExists), [true, true, false, false, false])
})
