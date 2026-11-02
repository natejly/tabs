import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import { outcomeContext, outcomeTools } from './outcomes.js'

test('outcomes: set creates a routine + record, context lists it, update rewrites, deleting the routine removes it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = ctx.agents.ensureMain()
  const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const run = (name: string, i: Record<string, unknown>) => outcomeTools.find((d) => d.name === name)!.run(i, { ctx, t, turn: {} } as never)
  assert.equal(outcomeContext(ctx, agent.id), undefined)
  await run('outcome_set', { goal: 'app stays crash-free', check: 'grep crashes in logs' })
  const r = ctx.scheduler.list(agent.id).find((x) => x.name === 'Outcome: app stays crash-free')!
  assert.equal(r.cron, '0 8 * * *')
  assert.match(r.prompt, /NO_REPLY/)
  assert.match(outcomeContext(ctx, agent.id)!, /app stays crash-free \[check: grep crashes in logs\]/)
  assert.match(await run('outcome_list', {}), /app stays crash-free/)
  await run('outcome_update', { id: r.id, check: 'query the crash table' })
  assert.match(ctx.scheduler.get(r.id)!.prompt, /query the crash table/)
  ctx.scheduler.remove(r.id)
  assert.equal(outcomeContext(ctx, agent.id), undefined)
  assert.equal(await run('outcome_list', {}), 'No outcomes.')
  cleanup()
})

test('an outcome run is isolated: it has routine_report and records its result (A14)', async () => {
  const claude = new FakeClaude([[text('NO_REPLY')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    await outcomeTools.find((d) => d.name === 'outcome_set')!.run({ goal: 'keep app crash-free', check: 'run tests' }, { ctx, t, turn: {} } as never)
    const r = ctx.scheduler.list(agent.id)[0]!
    ctx.scheduler.runNow(r.id)
    await waitFor(() => ctx.scheduler.get(r.id)!.lastResult !== null)
    assert.ok(claude.calls[0]!.tools.some((x) => 'name' in x && x.name === 'routine_report'))
    const after = ctx.scheduler.get(r.id)!
    assert.equal(after.lastResult?.outcome, 'quiet')
    assert.equal(after.runs, 1)
  } finally { cleanup() }
})
