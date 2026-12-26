import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NEEDS_UNATTENDED_MODEL, type Routine } from '@boathouse/protocol'
import { BudgetError, NeedsUnattendedModel, isTransient } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'

const blip = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
const items = (ctx: Ctx) => ctx.inbox.list({ includeArchived: true }).filter((i) => i.id.startsWith('routine-fail:'))

async function setup(fn: (c: { ctx: Ctx; main: string; r: Routine; runs: () => number; script: (f: (n: number) => Promise<string> | string) => void; pushes: string[] }) => Promise<void>) {
  const m = makeCtx(new FakeClaude([[text('ok')]]))
  const { ctx } = m
  try {
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Check mail', prompt: 'check', trigger: { kind: 'webhook' } } as never)
    ctx.triggers.retryMs = 5
    const pushes: string[] = []
    ctx.triggers.notifier = { push: async (_c, _a, p) => (pushes.push(p.message), 'sent') }
    let n = 0
    let f: (n: number) => Promise<string> | string = () => ''
    ctx.loop.runIsolated = (async () => f(++n)) as never
    await fn({ ctx, main, r, runs: () => n, script: (g) => { f = g }, pushes })
  } finally { m.cleanup() }
}
const fire = (ctx: Ctx, id: string) => ctx.triggers.fireRoutine(id, { label: 'webhook', text: '{}' })
const touch = (ctx: Ctx, id: string, name: string) => ctx.tx.add(`rt:${id}`, `rt:${id}:x`, { kind: 'tool_call', toolUseId: `u-${name}`, name, input: {}, status: 'done', startedAt: 1, endedAt: 2 })

test('sanity: the blip is a transient error', () => assert.equal(isTransient(blip()), true))

test('a transient failure that succeeds on the one retry leaves no Inbox item', async () => {
  await setup(async ({ ctx, r, runs, script }) => {
    script((n) => { if (n === 1) throw blip(); return '' })
    await fire(ctx, r.id)
    assert.equal(runs(), 2)
    assert.equal(items(ctx).length, 0)
    assert.equal(ctx.scheduler.get(r.id)!.lastResult?.outcome, 'quiet')
  })
})

test('a transient failure that keeps failing: three spaced retries, one Inbox item and one push', async () => {
  await setup(async ({ ctx, r, runs, script, pushes }) => {
    script(() => { throw blip() })
    await fire(ctx, r.id)
    assert.equal(runs(), 4)
    const [i] = items(ctx)
    assert.equal(items(ctx).length, 1)
    assert.equal(i!.title, 'Check mail did not run: the model could not be reached')
    assert.equal(i!.actionable, true)
    assert.ok(i!.href!.startsWith(`chat/${ctx.scheduler.get(r.id)!.agentId}`))
    assert.equal(pushes.length, 1)
  })
})

test('a non-transient failure is not retried and yields one item', async () => {
  await setup(async ({ ctx, r, runs, script }) => {
    script(() => { throw new Error('bad request') })
    await fire(ctx, r.id)
    assert.equal(runs(), 1)
    assert.equal(items(ctx).length, 1)
  })
})

test('a run that already used a tool that may write is not retried; one that only read is', async () => {
  await setup(async ({ ctx, r, runs, script }) => {
    script((n) => { touch(ctx, r.id, 'memory_recall'); if (n === 1) throw blip(); return '' })
    await fire(ctx, r.id)
    assert.equal(runs(), 2) // read-only: safe to repeat
    script(() => { touch(ctx, r.id, 'gmail_send'); throw blip() })
    const before = runs()
    await fire(ctx, r.id)
    assert.equal(runs() - before, 1) // unknown tool: may have sent something
    assert.equal(items(ctx).length, 1)
  })
})

test('repeated failures keep one item with a count, a good run retracts it', async () => {
  await setup(async ({ ctx, r, script, pushes }) => {
    script(() => { throw new Error('nope') })
    for (let i = 0; i < 3; i++) await fire(ctx, r.id)
    assert.equal(items(ctx).length, 1)
    assert.match(items(ctx)[0]!.summary, /3 times in a row/)
    assert.equal(pushes.length, 1) // only the first one pings
    script(() => '')
    await fire(ctx, r.id)
    assert.equal(items(ctx).length, 0)
  })
})

test('a spent budget surfaces; a halted server and a paused routine stay silent', async () => {
  await setup(async ({ ctx, r, script }) => {
    script(() => { throw new BudgetError('Daily spend limit reached') })
    await fire(ctx, r.id)
    assert.equal(items(ctx).length, 1)
    assert.equal(items(ctx)[0]!.id, `routine-fail:${r.id}:budget`)
    assert.match(items(ctx)[0]!.href!, /^chat\//)
    script(() => '')
    await fire(ctx, r.id)
    assert.equal(items(ctx).length, 0)
    ctx.settings.put({ halted: true }, 'owner')
    await fire(ctx, r.id)
    ctx.settings.put({ halted: false }, 'owner')
    ctx.scheduler.update(r.id, { paused: true }, undefined as never)
    await fire(ctx, r.id)
    assert.equal(items(ctx).length, 0)
  })
})

test('a routine on a plan Bot fails with a typed notice, and runs on the Background model once one is set', async () => {
  const fake = new FakeClaude([[text('ok')]])
  const gate = (m: string, s: string) => !(m.startsWith('claude-cli:') && !['user', 'task', 'triage'].includes(s))
  const claude = Object.assign(fake, {
    runsUnattended: gate,
    stream: async (req: never, h: never) => { if (!gate((req as { model: string }).model, (req as { source?: string }).source ?? 'user')) throw new NeedsUnattendedModel('plan only'); return FakeClaude.prototype.stream.call(fake, req, h) },
  })
  const m = makeCtx(claude as never)
  const { ctx } = m
  try {
    const bot = ctx.agents.update(ctx.agents.ensureMain().id, { model: 'claude-cli:claude-opus-5-5' })
    const r = ctx.scheduler.create(bot.id, { name: 'Daily', prompt: 'check', trigger: { kind: 'webhook' } } as never)
    ctx.triggers.notifier = { push: async () => 'sent' }
    await fire(ctx, r.id)
    const bad = ctx.scheduler.get(r.id)!.lastResult as { outcome: string; code?: string }
    assert.equal(bad.outcome, 'error')
    assert.equal(bad.code, NEEDS_UNATTENDED_MODEL)
    const card = items(ctx).find((i) => i.title === "Daily didn't run")
    assert.match(card!.summary, /Pick a model for background work:/)
    assert.ok(!ctx.tx.page(bot.id, undefined, 100, bot.currentSessionId).some((e) => e.body.kind === 'notice' && /stopped/.test(e.body.text)), 'the card is the one message')
    assert.deepEqual(card?.fix, { code: NEEDS_UNATTENDED_MODEL, routineId: r.id })
    assert.ok(ctx.tx.page(bot.id, undefined, 100, bot.currentSessionId).some((e) => e.body.kind === 'widget'), 'posted as a card the owner sees, not only state')
    ctx.settings.put({ reviewerModel: 'openai:gpt-5' } as never, 'owner') // what the picker's Save does
    await fire(ctx, r.id)
    assert.notEqual((ctx.scheduler.get(r.id)!.lastResult as { outcome: string }).outcome, 'error')
    assert.equal(items(ctx).length, 0, 'the card clears on the good run')
    assert.equal(fake.calls.at(-1)!.model, 'openai:gpt-5')
    assert.equal(ctx.agents.get(bot.id)!.model, 'claude-cli:claude-opus-5-5', "the Bot's own model is untouched")
  } finally { m.cleanup() }
})
