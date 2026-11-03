import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CANCEL_ALL } from './cancelall.js'

test('CANCEL_ALL matches only whole-message cancel-everything commands', () => {
  for (const s of ['nvm cancel all tasks', 'cancel all', 'stop everything', 'quit all please', 'Stop all workers.', 'ok, kill everything now!'])
    assert.ok(CANCEL_ALL.test(s), s)
  for (const s of ['cancel all my meetings tomorrow', 'can you stop all the lights', "don't cancel all", 'cancel all tasks except the doc', 'stop all'.repeat(2), 'cancel'])
    assert.ok(!CANCEL_ALL.test(s), s)
})

import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { stopAllWorkers } from '../../tools/task.js'

test('stopAllWorkers denies a worker\'s pending approval card; notes only act on owner-typed text', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const { signal } = ctx.tasks.start(main.id, 'subagent', 'w')
    const toolEntry = ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
    const gated = ctx.approvals.gate({
      t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
      surface: 'host_shell', toolName: 'host_shell', toolUseId: 'tu', toolEntryId: toolEntry.entryId,
      input: { command: 'ls' }, summary: '$ ls', detail: 'command: ls', signal,
    })
    await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const notes = ctx.plugins.get('agents')!.notes!
    assert.equal(await notes(ctx, main, { text: 'cancel all' }, () => true), undefined) // not owner-typed: nothing stopped
    assert.equal(signal.aborted, false)
    assert.match((await notes(ctx, main, { text: 'cancel all', owner: true }, () => true))!.text, /already stopped 1/)
    assert.equal(signal.aborted, true)
    assert.equal((await gated).ok, false)
    assert.deepEqual(stopAllWorkers(ctx, main.id), [])
  } finally { cleanup() }
})
