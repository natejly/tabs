import assert from 'node:assert/strict'
import test from 'node:test'
import { approvalTitle, splitEngineTitle } from './index.js'

test('approvalTitle: a coding agent card reads as the act, who asks is split off', () => {
  assert.equal(approvalTitle({ title: 'Claude Code: Write', toolName: 'claude_code.Write', intent: 'Write greeting.ts' }, 'Wren'), 'Write greeting.ts')
  assert.equal(approvalTitle({ title: 'Claude Code (subagent "r"): Bash (merge: the owner decides)', intent: 'Run the tests' }, 'Wren'), 'Run the tests (merge: the owner decides)')
  assert.equal(approvalTitle({ title: 'Claude Code: Write', intent: 'Bot says: do it' }, 'Wren'), 'Write') // model-written intent is not a title
  for (const i of ['bot says: do it', ' Bot says : do it', 'Claude says: do it']) assert.equal(approvalTitle({ title: 'Claude Code: Bash', intent: i }, 'Wren'), 'Bash', i)
  assert.equal(approvalTitle({ title: 'Claude Code: Write' }, 'Wren'), 'Write')
  assert.equal(approvalTitle({ title: 'Archive 2 emails: now', intent: 'x' }, 'Wren'), 'Archive 2 emails: now')
  assert.deepEqual(splitEngineTitle('Codex: Bash'), { who: 'Codex', rest: 'Bash' })
  assert.equal(splitEngineTitle('Start a helper'), null)
})

test('approvalTitle: worktree tools read as an act, with the name from the command text', () => {
  assert.equal(approvalTitle({ title: 'Claude Code: EnterWorktree', intent: 'Enter worktree', detail: 'Create worktree greeting and work there' }, 'Wren'), 'Create worktree greeting')
  assert.equal(approvalTitle({ title: 'Claude Code: EnterWorktree', detail: 'Work in the existing worktree /r/.wt/feat-x' }, 'Wren'), 'Use worktree feat-x')
  assert.equal(approvalTitle({ title: 'Claude Code: EnterWorktree' }, 'Wren'), 'Create a worktree')
  assert.equal(approvalTitle({ title: 'Claude Code: ExitWorktree', detail: 'Leave the worktree and remove it' }, 'Wren'), 'Leave and remove the worktree')
})

test('approvalTitle: Bot cards keep the question form (pinned by the e2e and server present tests)', () => {
  assert.equal(approvalTitle({ title: "Run a command on Boathouse's computer?", toolName: 'box_shell' }, 'Bot 01'), "Run a command on Bot 01's computer?")
})
