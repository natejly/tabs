import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NEEDS_UNATTENDED_MODEL, type Routine } from '@boathouse/protocol'
import { ConfigError, NeedsUnattendedModel, isTransient } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { ProviderError } from '../../providers/wire.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import { PlanStop } from '../chatgpt/pay.js'
import { flag, MAY_HAVE_ACTED } from './failures.js'
import { holdOf, keepEvent } from './hold.js'
import { putRun } from './runs.js'
import type { Stored } from './triggers.js'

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

test('used up computer time surfaces; a halted server and a paused routine stay silent', async () => {
  await setup(async ({ ctx, main, r, script }) => {
    ctx.usage.pause(main)
    await fire(ctx, r.id)
    assert.equal(items(ctx).length, 1)
    assert.equal(items(ctx)[0]!.id, `routine-fail:${r.id}:paused`)
    assert.match(items(ctx)[0]!.href!, /^chat\//)
    ctx.usage.unpause(main)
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

// ---- an outage is not the routine's fault; five real errors are ----

const row = (ctx: Ctx, id: string) => ctx.scheduler.get(id) as Stored
const daily = (ctx: Ctx, main: string) => ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
const nope = () => { throw new Error('nope') }
const notices = (ctx: Ctx, main: string) => ctx.tx.page(main, undefined, 200, ctx.agents.get(main)!.currentSessionId).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
/** The card's "Run now", as the owner taps it. */
const runNow = async (ctx: Ctx, id: string) => {
  assert.equal(await ctx.inbox.act(items(ctx)[0]!.id, 'run', { owner: true }), true)
  await waitFor(() => !ctx.triggers.busy(id))
}

for (const [name, fail, title] of [
  ['the model cannot be reached', () => { throw blip() }, 'the model could not be reached'],
  ['the model is not set up', () => { throw new ConfigError('No model is connected.') }, 'the model provider is not set up'],
  ['there is no key', () => { throw new PlanStop('Add an API key first.', 'config') }, 'the model provider is not set up'],
  ['the sign-in expired', () => { throw new ProviderError('OpenAI', 401, '{"error":"token_expired"}') }, 'the model provider refused the sign-in'],
] as [string, () => never, string][]) {
  test(`${name}, six runs in a row: the routine stays on, with one card, one push and one line in the chat`, async () => {
    await setup(async ({ ctx, main, script, pushes }) => {
      const r = daily(ctx, main)
      script(fail)
      for (let i = 0; i < 6; i++) await ctx.triggers.fireRoutine(r.id)
      assert.equal(row(ctx, r.id).state, 'active')
      assert.ok(row(ctx, r.id).nextRunAt)
      assert.deepEqual([items(ctx).length, pushes.length, notices(ctx, main).length], [1, 1, 1])
      assert.equal(items(ctx)[0]!.title, `Brief did not run: ${title}`)
      assert.match(items(ctx)[0]!.summary, /6 times in a row/)
      assert.doesNotMatch(items(ctx)[0]!.summary, /token_expired|[Pp]aused/)
    })
  })
}

test('an outage between real errors neither counts nor starts the count again: the fifth real one still pauses', async () => {
  await setup(async ({ ctx, main, script }) => {
    const r = daily(ctx, main)
    script(nope)
    for (let i = 0; i < 4; i++) await ctx.triggers.fireRoutine(r.id)
    script(() => { throw new ConfigError('No model is connected.') })
    for (let i = 0; i < 3; i++) await ctx.triggers.fireRoutine(r.id)
    assert.equal(row(ctx, r.id).state, 'active')
    script(nope)
    await ctx.triggers.fireRoutine(r.id)
    assert.deepEqual([row(ctx, r.id).state, row(ctx, r.id).pausedBy, row(ctx, r.id).nextRunAt], ['paused', 'errors', null])
  })
})

test('a routine paused after errors is back on once "Run now" works, and until then its card stays', async () => {
  await setup(async ({ ctx, main, script }) => {
    const r = daily(ctx, main)
    script(nope)
    for (let i = 0; i < 5; i++) await ctx.triggers.fireRoutine(r.id)
    await runNow(ctx, r.id)
    assert.deepEqual([row(ctx, r.id).state, items(ctx).length], ['paused', 1], 'it failed again')
    let release!: (v: string) => void
    ctx.loop.runIsolated = ((o: { onStopped: () => void }) => new Promise<string>((res) => { release = (v) => { o.onStopped(); res(v) } })) as never
    ctx.scheduler.runNow(r.id)
    await waitFor(() => !!release)
    release('')
    await waitFor(() => !ctx.triggers.busy(r.id))
    assert.deepEqual([row(ctx, r.id).lastResult?.text, row(ctx, r.id).state, items(ctx).length], ['Stopped', 'paused', 1], 'the owner stopped it')
    ctx.loop.runIsolated = (async () => '') as never
    await runNow(ctx, r.id)
    const now = row(ctx, r.id)
    assert.deepEqual([now.state, now.paused, now.pausedBy, now.errStreak, items(ctx).length], ['active', false, undefined, 0, 0])
    assert.ok(now.nextRunAt! > Date.now(), 'it has a next run')
    assert.match(notices(ctx, main).at(-1)!, /back on/)
  })
})

test('a routine the owner or Stop all paused stays paused after a good "Run now"', async () => {
  await setup(async ({ ctx, main, script }) => {
    const byHand = daily(ctx, main), halted = daily(ctx, main), again = daily(ctx, main)
    script(nope)
    for (let i = 0; i < 5; i++) await ctx.triggers.fireRoutine(again.id)
    ctx.scheduler.update(again.id, { paused: false }) // the owner resumed it, then thought better of it
    ctx.scheduler.update(again.id, { paused: true })
    ctx.scheduler.update(byHand.id, { paused: true })
    ctx.scheduler.update(halted.id, { paused: true, pausedBy: 'halt' })
    script(() => '')
    for (const r of [byHand, halted, again]) {
      await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
      assert.deepEqual([row(ctx, r.id).lastResult?.outcome, row(ctx, r.id).state, row(ctx, r.id).nextRunAt], ['quiet', 'paused', null])
    }
    assert.equal(row(ctx, halted.id).pausedBy, 'halt', 'Resume still offers it back')
  })
})

test('a routine an older version left paused after an outage comes back too, also when a "Run now" failed in between', async () => {
  await setup(async ({ ctx, main, script }) => {
    const r = daily(ctx, main)
    ctx.scheduler.put({ ...row(ctx, r.id), state: 'paused', errStreak: 5, lastResult: { at: 1, outcome: 'error', text: 'Paused after repeated errors' } })
    script(() => { throw new ConfigError('No model is connected.') })
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    assert.equal(row(ctx, r.id).state, 'paused')
    script(() => '')
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    assert.equal(row(ctx, r.id).state, 'active')
    assert.ok(row(ctx, r.id).nextRunAt)
  })
})

test('resumed by hand, the error count starts again: neither an outage nor one real error pauses it', async () => {
  await setup(async ({ ctx, main, script }) => {
    const r = daily(ctx, main)
    script(nope)
    for (let i = 0; i < 5; i++) await ctx.triggers.fireRoutine(r.id)
    ctx.scheduler.update(r.id, { paused: false })
    script(() => { throw blip() })
    await ctx.triggers.fireRoutine(r.id)
    script(nope)
    await ctx.triggers.fireRoutine(r.id)
    assert.deepEqual([row(ctx, r.id).state, row(ctx, r.id).pausedBy], ['active', undefined])
  })
})

// ---- what a spending limit left behind before the limits were removed ----

/** The card an older version posted. */
const oldCard = (ctx: Ctx, r: Routine, detail = 'This routine was skipped because its Bot hit a spending limit.', o = {}) => {
  flag(ctx, ctx.triggers.notifier, r as never, 'budget', 'the spending cap was reached', detail, { href: 'usage', ...o })
  kvSet(ctx.db, `routinefail:${r.id}:budget`, '4')
}
/** One start of the app, as far as routines go; waits for the runs it starts. */
const boot = async (ctx: Ctx) => {
  await ctx.plugins.get('routines')!.migrate!(ctx)
  ctx.inbox.reconcile()
  ctx.triggers.tickOnce()
  await new Promise((r) => setTimeout(r, 30))
}
const cards = (ctx: Ctx, r: Routine) => items(ctx).filter((i) => i.id.includes(r.id)).map((i) => i.id.split(':')[2]).sort()

test('update: a spending limit card of a routine that holds nothing goes at the next start, and its count with it', async () => {
  await setup(async ({ ctx, main, r, runs }) => {
    const daily = ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
    oldCard(ctx, r); oldCard(ctx, daily)
    await boot(ctx)
    assert.deepEqual([items(ctx).length, runs()], [0, 0], 'the card goes; nothing is run for it')
    assert.equal(kvGet(ctx.db, `routinefail:${r.id}:budget`), '0')
  })
})

test('update: a one-off a spending limit cut off keeps its card, the only way to run it', async () => {
  await setup(async ({ ctx, main, runs }) => {
    const once = ctx.scheduler.create(main, { name: 'Tomorrow', prompt: 'check', trigger: { kind: 'once', at: Date.now() + 3_600_000 } } as never)
    ctx.scheduler.put({ ...ctx.scheduler.get(once.id)!, state: 'done' } as never)
    oldCard(ctx, once)
    await boot(ctx)
    assert.deepEqual([cards(ctx, once), runs()], [['budget'], 0])
  })
})

test('update: an event a spending limit held is run at the next start', async () => {
  await setup(async ({ ctx, main, r, runs }) => {
    keepEvent(ctx, r.id, main, { label: 'webhook', text: '{"a":1}' })
    oldCard(ctx, r)
    await boot(ctx)
    assert.deepEqual([runs(), holdOf(ctx, r.id), cards(ctx, r)], [1, undefined, []])
  })
})

test('update: a held event is released once: a run that sends and then fails is not run again by later starts', async () => {
  await setup(async ({ ctx, main, r, runs, script }) => {
    keepEvent(ctx, r.id, main, { label: 'webhook', text: '{"a":1}' })
    oldCard(ctx, r)
    script(() => { touch(ctx, r.id, 'gmail_send'); throw new Error('bad request') })
    for (let i = 0; i < 3; i++) await boot(ctx)
    assert.equal(runs(), 1, 'exactly one send')
    assert.equal(holdOf(ctx, r.id)!.events.length, 1, 'kept for the owner')
    assert.deepEqual(cards(ctx, r), ['failed'])
    assert.match(items(ctx)[0]!.summary, new RegExp(MAY_HAVE_ACTED))
  })
})

test('update: a held event waits for the owner when any card says a repeat could double something', async () => {
  const cases: [string, (ctx: Ctx, r: Routine) => void][] = [
    ['its own card', (ctx, r) => oldCard(ctx, r, 'The run was cut off when its Bot hit a spending limit.', { acted: true })],
    ['another card, with an error long enough to cut the sentence off', (ctx, r) => { oldCard(ctx, r); flag(ctx, ctx.triggers.notifier, r as never, 'failed', 'it failed', 'x'.repeat(400), { acted: true }) }],
    ['a card shared with other routines', (ctx, r) => { oldCard(ctx, r); flag(ctx, ctx.triggers.notifier, r as never, 'unreachable', 'the model could not be reached', 'socket hang up', { acted: true }) }],
    ['a run the app closed on after it had sent', (ctx, r) => { oldCard(ctx, r); touch(ctx, r.id, 'gmail_send'); putRun(ctx, r.id, r.agentId, { id: 'cut', startedAt: 1, status: 'running' }) }],
  ]
  for (const [name, arrange] of cases) {
    await setup(async ({ ctx, main, r, runs }) => {
      keepEvent(ctx, r.id, main, { label: 'webhook', text: '{"a":1}' })
      arrange(ctx, r)
      for (let i = 0; i < 2; i++) await boot(ctx)
      assert.deepEqual([runs(), holdOf(ctx, r.id)!.events.length, cards(ctx, r).includes('budget')], [0, 1, true], name)
    })
  }
})
