import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

const hold = (claude: FakeClaude) => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const orig = claude.stream.bind(claude)
  let n = 0
  claude.stream = async (req: any, h: any) => { if (n++ === 0) await gate; return orig(req, h) }
  return release
}

// automation-jobs-05: cron slots that land during a run leave one waiting fire, not a replay of each.
test('payload-less fires during a run queue once', async () => {
  const claude = new FakeClaude(Array.from({ length: 8 }, () => [text('NO_REPLY')]))
  const release = hold(claude)
  const m = makeCtx(claude)
  const { ctx } = m
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Every 15', prompt: 'check', cron: '*/15 * * * *' })
    ctx.scheduler.runNow(r.id)
    await waitFor(() => claude.calls.length === 0 && (ctx.triggers as any).running.has(r.id))
    for (let i = 0; i < 4; i++) (ctx.scheduler as any).fire(r.id)
    release()
    await waitFor(() => !(ctx.triggers as any).running.has(r.id) && (ctx.triggers as any).pending.get(r.id)?.length !== 1, 5000)
    await new Promise((x) => setTimeout(x, 300))
    assert.equal(claude.calls.length, 2, `model calls ${claude.calls.length}`) // the first run plus one queued copy
  } finally { await new Promise((x) => setTimeout(x, 300)); m.cleanup() }
})

// automation-jobs-06: an outside Stop is recorded as stopped, never as a failure.
test('a routine run stopped from outside is not an error', async () => {
  const claude = new FakeClaude([[text('partial')]])
  const release = hold(claude)
  const m = makeCtx(claude)
  const { ctx } = m
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Stopme', prompt: 'check', cron: '*/15 * * * *' })
    ctx.scheduler.runNow(r.id)
    await waitFor(() => (ctx.triggers as any).running.has(r.id))
    ;(ctx.loop as any).stopWorkers(main)
    release()
    await waitFor(() => !(ctx.triggers as any).running.has(r.id))
    const cur = ctx.scheduler.get(r.id) as any
    assert.equal(cur.lastResult?.text, 'Stopped')
    assert.equal(cur.errStreak ?? 0, 0)
  } finally { await new Promise((x) => setTimeout(x, 300)); m.cleanup() }
})
