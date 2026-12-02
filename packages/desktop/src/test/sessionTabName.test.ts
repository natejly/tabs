import assert from 'node:assert/strict'
import { test } from 'node:test'
import { repoFromCwd, sessionTabName, sessionTabTip } from '../renderer/src/plugins/claude-code/tab/tabName'
import { isSleepNote } from '../renderer/src/plugins/claude-code/tab/clean'

test('a real title is the name; a long one is cut at a word with its full text kept for the tooltip', () => {
  assert.equal(sessionTabName({ title: 'Fix queued messages' }), 'Fix queued messages')
  const long = 'Refactor the settings page to use the new form kit'
  assert.equal(sessionTabName({ title: long }), 'Refactor the settings…')
  assert.equal(sessionTabTip({ title: long }), long)
})

test('a slug title is humanized and shortened', () => {
  assert.equal(sessionTabName({ title: 'survey-map-app-with-a-long-name' }), 'Survey map app')
  assert.equal(sessionTabName({ title: 'survey-map-app-with-a-lon...' }), 'Survey map app')
  assert.equal(sessionTabName({ title: 'fix-queued-3f9a' }), 'Fix queued')
})

test('no good title: repo plus a non-default branch', () => {
  assert.equal(sessionTabName({ title: 'Coding session', repo: 'app', branch: 'fix/queued' }), 'app · fix/queued')
  assert.equal(sessionTabName({ title: '', repo: 'app', branch: 'main' }), 'app')
  assert.equal(sessionTabName({ repo: 'app', branch: 'boathouse/fix-queued-3f9a' }), 'app · boathouse/fix-queued')
})

test('a worktree path gives its repo, never the worktree hash', () => {
  assert.equal(repoFromCwd('/Users/n/code/app/.claude/worktrees/fix-queued-3f9a'), 'app')
  assert.equal(repoFromCwd('/Users/n/wt/app-0123456789/fix-queued-3f9a/'), 'app')
  assert.equal(repoFromCwd('/Users/n/code/app'), 'app')
  assert.equal(sessionTabName({ cwd: '/Users/n/code/app/.claude/worktrees/x-3f9a1c' }), 'app')
})

test('no information, a placeholder or a raw id: New session', () => {
  assert.equal(sessionTabName({}), 'New session')
  assert.equal(sessionTabName({ title: 'Coding' }), 'New session')
  assert.equal(sessionTabName({ title: '3f2a9c1e-5b7d-4e1a-8c3f-1a2b3c4d5e6f' }), 'New session')
  assert.equal(sessionTabName({ title: 'cc_3f2a9c1e5b7d', scratch: true, repo: 'Scratch folder' }), 'New session')
})

test('the sleep note is recognised, other notes are not', () => {
  assert.equal(isSleepNote({ kind: 'note', text: 'The computer was asleep for about 12 min; activity clocks were restarted so it is not counted as silence' }), true)
  assert.equal(isSleepNote({ kind: 'note', text: 'Closed after 20 min idle; Resume continues it' }), false)
  assert.equal(isSleepNote({ kind: 'text', text: 'The computer was asleep for about 3 min; activity clocks were restarted' }), false)
})
