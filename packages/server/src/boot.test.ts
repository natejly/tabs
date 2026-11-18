import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { DEFAULT_APPROVAL_MODES } from '@boathouse/protocol'
import { loadConfig } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { Coll, kvGet, kvSet } from './db.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { FakeClaude, text, toolUse, waitFor } from './testutil.js'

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

test('a restored owner card, approved after restart, runs the call once and the turn finishes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-boot-'))
  let ran = 0
  const wr = { id: 'mcp:wr', name: 'Writer', icon: 'x', version: '1', description: 'writes', hot: ['wr_write'], outbound: [], defaultEnabled: false, tools: [{ name: 'wr_write', description: 'write', properties: {}, required: [], write: true, summary: () => 'write', run: async () => (ran++, 'WROTE') }] }
  const claude = new FakeClaude([[toolUse('t1', 'wr_write', { path: '/a' })], [text('FINAL')], [text('spare')]])
  const mk = () => createCtx({ claude, cfg: loadConfig({}, root), plugins: [wr as never], slotDefaults: { retrieval: 'keyword' } as never })
  const ctx1 = mk()
  const main = ctx1.agents.ensureMain().id
  ctx1.settings.put({ autonomyOverride: true, approvalModes: DEFAULT_APPROVAL_MODES, assistant: { decide: false } }, 'owner')
  ctx1.agents.update(main, { autoMode: false, plugins: [...LEGACY_PLUGINS, 'mcp:wr'], approvalModes: { writes: 'needs-approval' } } as never)
  await ctx1.loop.sendPrompt({ agentId: main, messageId: 'm1', text: 'write it', initiator: 'user' })
  await waitFor(() => ctx1.approvals.pending().length === 1)
  const rowState = (c: Ctx) => (c.db.prepare('SELECT state FROM approval_resume').all() as { state: string }[]).map((r) => r.state)
  assert.deepEqual(rowState(ctx1), ['pending'])
  ctx1.tasks.stop(); ctx1.plugins.stop(); ctx1.scheduler.stop(); ctx1.db.close() // the crash: the turn never finishes
  const ctx = mk()
  try {
    await recover(ctx)
    const [card] = ctx.approvals.pending()
    assert.ok(card, 'the card is pending again')
    assert.equal(ran, 0)
    ctx.approvals.resolve(card!.approvalId, 'allow-once', undefined, undefined, card!.actionHash, 'owner')
    await waitFor(() => claude.calls.length >= 2)
    await ctx.loop.idle(main)
    assert.equal(ran, 1, 'the approved call ran exactly once')
    assert.match(JSON.stringify(claude.calls.at(-1)!.messages), /WROTE/, 'the model saw the tool result')
    const body = ctx.tx.page(main).map((e) => e.body)
    assert.ok(body.some((b) => b.kind === 'assistant_text' && /FINAL/.test(b.text)), 'the final reply landed')
    const tool = body.find((b) => b.kind === 'tool_call')
    assert.equal(tool?.kind === 'tool_call' && tool.status, 'done')
    assert.deepEqual(rowState(ctx), ['consumed'])
    assert.equal(ctx.agents.get(main)?.status, 'idle')
  } finally { ctx.tasks.stop(); ctx.plugins.stop(); ctx.scheduler.stop(); ctx.db.close(); fs.rmSync(root, { recursive: true, force: true }) }
})
