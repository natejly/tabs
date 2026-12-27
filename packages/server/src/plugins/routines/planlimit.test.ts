import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { StreamHandlers, TurnRequest } from '../../claude.js'
import { PlanStop } from '../chatgpt/pay.js'

class Plan extends FakeClaude {
  until = 0
  outMidRun = 0
  limitedUntil = () => this.until
  override async stream(req: TurnRequest, h: StreamHandlers) {
    if (this.outMidRun) throw new PlanStop('Claude plan limit reached.', 'plan_limit', this.outMidRun)
    return super.stream(req, h)
  }
}

// The Claude plan ran out: a background routine waits for the reset instead of failing, counting toward a pause, or spawning anything.
test('a spent plan skips routines until its reset (no error streak, no pause), tells the owner once, and runs again after', async () => {
  const claude = new Plan([[{ type: 'text', text: 'Quiet.', citations: null }]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain()
    const r = ctx.scheduler.create(a.id, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
    claude.until = Date.now() + 3_600_000
    for (let i = 0; i < 7; i++) await ctx.triggers.fireRoutine(r.id)
    assert.equal(claude.calls.length, 0, 'no model call while the plan is out')
    const cur = ctx.scheduler.get(r.id)!
    assert.equal(cur.state, 'active', 'seven skips never pause it')
    assert.equal(cur.lastResult?.text, 'skipped (plan limit)')
    const cards = ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:all:plan'))
    assert.equal(cards.length, 1, 'one card, not one per skip')
    assert.match(cards[0]!.summary, /runs again by itself/)
    claude.until = 0
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(claude.calls.length, 1)
    assert.equal(ctx.inbox.list().filter((i) => i.id.includes(':plan')).length, 0, 'the card clears on the next good run')
  } finally { cleanup() }
})

test('"Run now" on a paused routine while the plan is out: the card does not promise a run at the reset', async () => {
  const claude = new Plan([])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const r = ctx.scheduler.create(ctx.agents.ensureMain().id, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
    ctx.scheduler.update(r.id, { paused: true })
    claude.until = Date.now() + 3_600_000
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    const [card] = ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:'))
    assert.match(card!.summary, /^The Claude plan is out until about .*\. Nothing was charged\.$/)
  } finally { cleanup() }
})

test('a plan that runs out mid-run is a skip, not an error', async () => {
  const claude = new Plan([])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain()
    const r = ctx.scheduler.create(a.id, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
    claude.outMidRun = Date.now() + 3_600_000
    for (let i = 0; i < 6; i++) await ctx.triggers.fireRoutine(r.id)
    const cur = ctx.scheduler.get(r.id)!
    assert.equal(cur.state, 'active')
    assert.equal(cur.lastResult?.text, 'skipped (plan limit)')
    assert.ok(!ctx.audit.list().some((x: { kind: string }) => x.kind === 'routine_error'), 'not audited as an error')
  } finally { cleanup() }
})
