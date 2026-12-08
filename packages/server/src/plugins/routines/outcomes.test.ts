import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { undoCall } from '../../toolpipeline.js'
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

// S6/A9: on a tainted turn at High these raise a card exactly like routine_create does.
for (const tool of ['outcome_set', 'outcome_update', 'routine_delete'] as const) {
  test(`tainted turn at High: ${tool} raises a taint_forced_approval card`, async () => {
    const claude = new FakeClaude([[text('placeholder')], [text('ok')]])
    const { ctx, cleanup } = makeCtx(claude)
    try {
      ctx.settings.put({ autonomyOverride: false, autonomy: 'high' }, 'owner')
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { autoMode: false })
      const r = ctx.scheduler.create(main.id, { name: 'Weekly report', prompt: 'do report', cron: '0 9 * * 1' })
      const input = { outcome_set: { goal: 'g', check: 'c' }, outcome_update: { id: r.id, check: 'c2' }, routine_delete: { id: r.id } }[tool]
      claude.script[0] = [toolUse('t1', tool, input)]
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u1', text: 'summarize my mail', inheritSources: ['gmail'] } as never)
      await waitFor(() => ctx.approvals.pending().length > 0, 3000)
      assert.equal(ctx.approvals.pending()[0]!.toolName, tool)
      assert.equal(ctx.audit.list({ limit: 50 }).filter((a) => a.kind === 'taint_forced_approval' && (a.data as { tool?: string }).tool === tool).length, 1)
      if (tool === 'routine_delete') assert.ok(ctx.scheduler.get(r.id), 'nothing deleted before the owner answers')
      await ctx.approvals.resolve(ctx.approvals.pending()[0]!.approvalId, 'deny')
      await ctx.loop.idle(main.id)
    } finally { cleanup() }
  })
}

test('routine_delete offers Restore, which puts the same routine back', async () => {
  const claude = new FakeClaude([[text('placeholder')], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ autonomyOverride: false, autonomy: 'high' }, 'owner')
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { autoMode: false })
    const r = ctx.scheduler.create(main.id, { name: 'Weekly report', prompt: 'do report', cron: '0 9 * * 1' })
    claude.script[0] = [toolUse('t1', 'routine_delete', { id: r.id })]
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u1', text: 'drop the weekly report' })
    await ctx.loop.idle(main.id)
    assert.equal(ctx.scheduler.get(r.id), undefined)
    const e = ctx.tx.page(main.id).find((x) => x.body.kind === 'tool_call' && x.body.name === 'routine_delete')!
    const u = (e.body as { undo?: { label: string; tool: string } }).undo
    assert.equal(u?.label, 'Restore routine')
    await undoCall(ctx, e.entryId)
    const back = ctx.scheduler.get(r.id)!
    assert.equal(back.name, 'Weekly report')
    assert.equal(back.cron, '0 9 * * 1')
  } finally { cleanup() }
})
