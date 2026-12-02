import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FakeBox, FakeClaude, makeCtx, text, toolUse } from './testutil.js'

test('plan: an identical verification command re-runs and returns fresh output', async () => {
  let n = 0
  const box = new FakeBox()
  box.exec = async (_a: string, command: string) => { box.commands.push(command); n++; return { output: n === 1 ? 'FAIL 3 tests\n' : 'PASS all tests\n', exitCode: 0 } }
  const todos = [{ id: 's1', content: 'run tests', status: 'in_progress' }, { id: 's2', content: 'fix', status: 'pending' }, { id: 's3', content: 'rerun tests', status: 'pending' }]
  const claude = new FakeClaude([
    [toolUse('t0', 'todo_write', { todos })],
    [toolUse('t1', 'box_shell', { command: 'npm test' })],
    [toolUse('t2', 'box_shell', { command: 'echo fixed > a.txt' })],
    [toolUse('t3', 'box_shell', { command: 'npm test' })],
    [text('done')],
  ])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'a', text: 'fix the tests' })
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['npm test', 'echo fixed > a.txt', 'npm test'])
    const calls = ctx.tx.page(main.id).map((e) => e.body).filter((b) => b.kind === 'tool_call')
    const third = calls.find((b) => b.kind === 'tool_call' && b.toolUseId === 't3')
    assert.ok(third && third.kind === 'tool_call' && /PASS all tests/.test(third.output ?? '') && !/not run again/.test(third.output ?? ''))
  } finally { cleanup() }
})
