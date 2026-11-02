import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loadConfig } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { Coll, kvGet, kvSet } from './db.js'
import { FakeClaude, text } from './testutil.js'

// Two contexts on one data root: the first leaves a crash behind, the second boots through recover().
async function boot(setup: (ctx: Ctx, main: string) => void, replies = 3): Promise<{ ctx: Ctx; main: string; claude: FakeClaude; seen: () => string; done: () => void }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-boot-'))
  const claude = new FakeClaude(Array.from({ length: replies }, (_, i) => [text(`reply ${i}`)]))
  const mk = () => createCtx({ claude, cfg: loadConfig({}, root), plugins: [], slotDefaults: { retrieval: 'keyword' } as never })
  const ctx1 = mk()
  const main = ctx1.agents.ensureMain().id
  ctx1.agents.update(main, { autoMode: false })
  setup(ctx1, main)
  ctx1.tasks.stop(); ctx1.plugins.stop(); ctx1.scheduler.stop(); ctx1.db.close()
  const ctx = mk()
  await recover(ctx)
  await new Promise((r) => setTimeout(r, 500))
  await ctx.loop.idle(main)
  return {
    ctx, main, claude, seen: () => JSON.stringify(claude.calls.map((c) => c.messages)),
    done: () => { ctx.tasks.stop(); ctx.plugins.stop(); ctx.scheduler.stop(); ctx.db.close(); fs.rmSync(root, { recursive: true, force: true }) },
  }
}
const queueOwner = (ctx: Ctx, main: string): void => {
  ctx.tx.add(main, ctx.agents.get(main)!.currentSessionId, { kind: 'user_message', text: 'OWNER QUEUED MSG', initiator: 'user' } as never, undefined, 'q1')
  kvSet(ctx.db, `queue:${main}`, JSON.stringify([{ messageId: 'q1', text: 'OWNER QUEUED MSG', initiator: 'user', at: Date.now(), steer: false }]))
}

test('A4: a missed cron routine at boot does not drop the persisted owner queue', async () => {
  const b = await boot((ctx, main) => {
    const cron = ctx.scheduler.create(main, { name: 'Nightly', prompt: 'do nightly', cron: '0 3 * * *' })
    new Coll<never>(ctx.db, 'routines').put({ ...ctx.scheduler.get(cron.id), nextRunAt: Date.now() - 3600_000 } as never)
    queueOwner(ctx, main)
  })
  try {
    assert.ok(b.seen().includes('OWNER QUEUED MSG'), 'owner message reached the model')
    assert.ok(b.seen().includes('do nightly'), 'the routine still ran')
    assert.equal(JSON.parse(kvGet(b.ctx.db, `queue:${b.main}`) ?? '[]').length, 0, 'queue consumed')
  } finally { b.done() }
})

test('A4: an orphaned running task at boot does not drop the persisted owner queue', async () => {
  const b = await boot((ctx, main) => {
    ctx.tasks.start(main, 'subagent', 'long worker', undefined, { sessionId: 's' })
    queueOwner(ctx, main)
  })
  try {
    assert.ok(b.seen().includes('OWNER QUEUED MSG'), 'owner message reached the model')
    assert.ok(b.seen().includes('server restarted'), 'the worker wake ran')
    assert.equal(JSON.parse(kvGet(b.ctx.db, `queue:${b.main}`) ?? '[]').length, 0, 'queue consumed')
  } finally { b.done() }
})

test('A13: boot while halted leaves a due cron routine untouched; after Resume the next tick runs it', async () => {
  let id = ''
  const b = await boot((ctx, main) => {
    id = ctx.scheduler.create(main, { name: 'Nightly', prompt: 'do nightly', cron: '0 3 * * *' }).id
    ctx.settings.setHalted(true)
    new Coll<never>(ctx.db, 'routines').put({ ...ctx.scheduler.get(id), nextRunAt: Date.now() - 3600_000 } as never)
  })
  try {
    assert.equal(b.claude.calls.length, 0)
    const r = b.ctx.scheduler.get(id)!
    assert.equal(r.lastRunAt, null, 'not marked as run')
    assert.ok(r.nextRunAt != null && r.nextRunAt <= Date.now(), 'still due')
    assert.ok(!b.ctx.tx.page(b.main).some((e) => e.body.kind === 'routine_event' && e.body.event === 'fired'), 'no fired event')
    b.ctx.settings.setHalted(false)
    b.ctx.scheduler.tick()
    await new Promise((res) => setTimeout(res, 300))
    await b.ctx.loop.idle(b.main)
    assert.ok(b.seen().includes('do nightly'), 'runs after Resume')
  } finally { b.done() }
})
