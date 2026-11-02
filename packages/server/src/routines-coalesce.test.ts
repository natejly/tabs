import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kvGet } from './db.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

// A12: four cron slots passing while the owner turn is busy must not leave four queued copies.
test('routine fires behind a busy Bot queue at most one routine message', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const claude = new FakeClaude(Array.from({ length: 8 }, () => [text('ok')]))
  const orig = claude.stream.bind(claude)
  let n = 0
  claude.stream = async (req: any, h: any) => { if (n++ === 0) await gate; return orig(req, h) }
  const m = makeCtx(claude)
  const { ctx } = m
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Every 15', prompt: 'check', cron: '*/15 * * * *' })
    void ctx.loop.sendPrompt({ agentId: main, messageId: 'u1', text: 'long owner turn' })
    await waitFor(() => claude.calls.length === 0 && ctx.loop.hasActiveRun(main))
    for (let i = 0; i < 4; i++) (ctx.scheduler as any).fire(r.id)
    await new Promise((x) => setTimeout(x, 100))
    const q = JSON.parse(kvGet(ctx.db, `queue:${main}`) ?? '[]')
    assert.ok(q.filter((x: any) => x.initiator === 'routine').length <= 1)
    release()
    await ctx.loop.idle(main)
    assert.ok(claude.calls.length <= 2, `model calls ${claude.calls.length}`)
  } finally { await new Promise((x) => setTimeout(x, 300)); m.cleanup() } // let isolated routine runs drain
})
