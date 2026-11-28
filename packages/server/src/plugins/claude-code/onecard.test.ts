import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { runWidgetAction } from '../core/widgets.js'
import { Gate, init, installFake, newRec, setup, toolUse } from './fakesdk.js'
import { mem } from './memory.js'
import { startSession, stop } from './runner.js'
import { sessions } from './store.js'

// One ask, one place to answer: the session card carries Approve/Deny. The approval entry stays (it counts as pending for the notch, unread and voice) but draws nothing in the chat, and the "Needs you" message is not posted next to it.
test('a session ask posts no second card and no "Needs you" message; the approval still counts as pending', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root, {}, false)
  const fake = installFake([[init(), toolUse('t1', 'Bash', { command: 'echo a > b' }), { wait: new Gate().promise }]])
  const origLevel = mem.level
  mem.level = () => 50
  try {
    const agent = ctx.agents.ensureMain()
    const rec = newRec(agent.id, root, { origin: 'user' })
    await startSession(ctx, rec)
    const decided = fake.fakes[0]!.options.canUseTool!('Bash', { command: 'echo a > b' }, { signal: new AbortController().signal, toolUseID: 't1' } as never)
    await waitFor(() => !!sessions(ctx).get(rec.id)?.waiting?.approvalId)
    const approvals = ctx.tx.page(agent.id, undefined, 100, agent.currentSessionId).filter((e) => e.body.kind === 'approval')
    assert.equal(approvals.length, 1)
    assert.equal((approvals[0]!.body as { status: string; folded?: boolean }).status, 'pending')
    assert.equal((approvals[0]!.body as { folded?: boolean }).folded, true)
    const card = approvals[0]!.body as { command?: string; open?: { kind: string; ref: string; label: string } }
    assert.equal(card.command, 'echo a > b') // what the chat card shows
    assert.deepEqual(card.open && { kind: card.open.kind, ref: card.open.ref, label: card.open.label }, { kind: 'code', ref: rec.id, label: 'Open session' })
    assert.equal(ctx.inbox.get(`code:${rec.id}`), undefined) // no "Needs you" message beside the card
    ctx.approvals.resolve(sessions(ctx).get(rec.id)!.waiting!.approvalId!, 'deny')
    assert.equal((await decided)?.behavior, 'deny')
  } finally {
    await stop(ctx, 'x').catch(() => undefined)
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => undefined)
    fake.restore()
    mem.level = origLevel
    cleanup()
  }
})

// A click lands on the ask the card showed, never on the next one: a double-click or a slow card update must not approve a call the owner never saw.
test('the session card answers only the ask it showed: a stale approvalId is refused and that ask stays pending', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root, {}, false)
  const fake = installFake([[init(), toolUse('t1', 'Bash', { command: 'echo a > b' }), { wait: new Gate().promise }]])
  const origLevel = mem.level
  mem.level = () => 50
  try {
    const agent = ctx.agents.ensureMain()
    const rec = newRec(agent.id, root, { origin: 'user' })
    await startSession(ctx, rec)
    const decided = fake.fakes[0]!.options.canUseTool!('Bash', { command: 'echo a > b' }, { signal: new AbortController().signal, toolUseID: 't1' } as never)
    await waitFor(() => !!sessions(ctx).get(rec.id)?.waiting?.approvalId && !!sessions(ctx).get(rec.id)?.cardId)
    const s = sessions(ctx).get(rec.id)!
    await assert.rejects(runWidgetAction(ctx, s.cardId!, 'approve', { approvalId: 'an-earlier-ask' }, { kind: 'owner' } as never), /asked for something else/)
    assert.equal(ctx.approvals.isPending(s.waiting!.approvalId!), true) // not answered by the stale click
    await runWidgetAction(ctx, s.cardId!, 'approve', { approvalId: s.waiting!.approvalId }, { kind: 'owner' } as never)
    assert.equal((await decided)?.behavior, 'allow')
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => undefined)
    fake.restore()
    mem.level = origLevel
    cleanup()
  }
})
