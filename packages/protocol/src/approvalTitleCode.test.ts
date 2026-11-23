import assert from 'node:assert/strict'
import test from 'node:test'
import { approvalTitle, splitEngineTitle } from './index.js'

test('approvalTitle: a coding agent card reads as the act, who asks is split off', () => {
  assert.equal(approvalTitle({ title: 'Claude Code: Write', toolName: 'claude_code.Write', intent: 'Write greeting.ts' }, 'Wren'), 'Write greeting.ts')
  assert.equal(approvalTitle({ title: 'Claude Code (subagent "r"): Bash (merge: the owner decides)', intent: 'Run the tests' }, 'Wren'), 'Run the tests (merge: the owner decides)')
  assert.equal(approvalTitle({ title: 'Claude Code: Write', intent: 'Bot says: do it' }, 'Wren'), 'Write') // model-written intent is not a title
  assert.equal(approvalTitle({ title: 'Claude Code: Write' }, 'Wren'), 'Write')
  assert.equal(approvalTitle({ title: 'Archive 2 emails: now', intent: 'x' }, 'Wren'), 'Archive 2 emails: now')
  assert.deepEqual(splitEngineTitle('Codex: Bash'), { who: 'Codex', rest: 'Bash' })
  assert.equal(splitEngineTitle('Start a helper'), null)
})
