import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { NEEDS_UNATTENDED_MODEL, type Routine } from '@tabs/protocol'
import { ChatGPTError } from '@siwc/local'
import { ConfigError, NeedsUnattendedModel, isTransient, type ClaudeClient } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { clean } from '../../inbox.js'
import { createRouter } from '../../providers/router.js'
import { ProviderError } from '../../providers/wire.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import { PlanStop, type PlanSource } from '../chatgpt/pay.js'
import { rig } from '../claude-plan/rig.js'
import { runWidgetAction } from '../core/widgets.js'
import { localBaseFor } from '../local/index.js'
import { clearFailures, flag, MAY_HAVE_ACTED } from './failures.js'
import { doneEvents, holdOf, keepEvent, setResume } from './hold.js'
import { putRun, type RunRec } from './runs.js'
import { migrateRoutines, type Stored } from './triggers.js'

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

test('an outage that came and went 60 times: the next one is still one card and one push, and a good run takes it away', async () => {
  await setup(async ({ ctx, r, script, pushes }) => {
    let now = Date.now()
    ctx.triggers.now = () => now
    ctx.triggers.retryMs = 0
    const run = (down: boolean) => { now += 3_600_000 /* past the hourly limit on runs */; script(() => { if (down) throw blip(); return '' }); return fire(ctx, r.id) }
    for (let i = 0; i < 60; i++) { await run(true); await run(false) }
    assert.deepEqual([pushes.length, items(ctx).length], [60, 0], 'each outage was told once, and is over')
    for (let i = 0; i < 3; i++) await run(true)
    assert.deepEqual(items(ctx).map((i) => i.id), ['routine-fail:all:unreachable'])
    assert.match(items(ctx)[0]!.summary, /3 times in a row/)
    assert.equal(pushes.length, 61)
    await run(false)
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

// The same through the real clients: each says "down" in its own words, and withGuards and the loop sit in between.
const plan = (token: PlanSource['token']): (() => PlanSource) => () => ({ serves: async () => true, token, allowFallback: () => true, planOnly: () => false, apiKey: () => undefined, needsSignIn() {}, note() {} })
const DEAD = "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"
const nothing = () => undefined
for (const [name, model, router, title, says] of [
  ['the Claude plan, no internet', 'claude-cli:claude-sonnet-5-5', (_ctx, cli) => createRouter(nothing, undefined, undefined, undefined, () => cli), 'the model could not be reached', /check your internet or DNS/],
  ['a local model, no server up', 'local:qwen', (ctx) => createRouter(nothing, undefined, (m) => localBaseFor(ctx(), m)), 'the model could not be reached', /No local model server is running/],
  ['a local model, no server known', 'local:qwen', () => createRouter(nothing), 'the model could not be reached', /No local model server is running/],
  ['ChatGPT, no internet when its sign-in needs a refresh', 'openai:gpt-5.5', () => createRouter(nothing, undefined, undefined, plan(async () => { throw new ChatGPTError('network_error', 'Could not reach ChatGPT. Check your connection and try again.', true) })), 'the model could not be reached', /Could not reach ChatGPT/],
  ['ChatGPT, sign-in expired', 'openai:gpt-5.5', () => createRouter(nothing, undefined, undefined, plan(async () => ({ failed: true }))), 'the model provider refused the sign-in', /Your ChatGPT sign-in expired\. Sign in again/],
] as [string, string, (ctx: () => Ctx, cli: ClaudeClient) => ClaudeClient, string, RegExp][]) {
  test(`${name}, six runs in a row: the routine stays on and the card says why`, async () => {
    const cli = rig({ turns: [[{ resultError: DEAD, result: { api_error_status: null, api_error: 'connection_failed' } }]] })
    const m = makeCtx(router(() => m.ctx, cli.client))
    const { ctx } = m
    try {
      ctx.triggers.notifier = { push: async () => 'sent' }
      ctx.triggers.retryMs = 1
      const main = ctx.agents.update(ctx.agents.ensureMain().id, { model }).id
      const r = daily(ctx, main)
      for (let i = 0; i < 6; i++) await ctx.triggers.fireRoutine(r.id)
      assert.deepEqual([row(ctx, r.id).state, row(ctx, r.id).errStreak, row(ctx, r.id).lastResult?.outcome], ['active', 0, 'error'])
      assert.equal(holdOf(ctx, r.id)?.resumeAt, undefined, 'its next run is the next slot')
      assert.deepEqual(items(ctx).map((i) => i.title), [`Brief did not run: ${title}`])
      assert.match(items(ctx)[0]!.summary, says)
      assert.match(items(ctx)[0]!.summary, /6 times in a row/)
      if (model.startsWith('claude-cli:')) assert.equal(cli.of('start').length, 6, 'the CLI has already retried, so a run is one try')
    } finally { m.cleanup(); cli.cleanup() }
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
    const byHand = daily(ctx, main), halted = daily(ctx, main), again = daily(ctx, main), tried = daily(ctx, main)
    script(nope)
    for (let i = 0; i < 5; i++) await ctx.triggers.fireRoutine(again.id)
    ctx.scheduler.update(again.id, { paused: false }) // the owner resumed it, then thought better of it
    ctx.scheduler.update(again.id, { paused: true })
    ctx.scheduler.update(byHand.id, { paused: true })
    ctx.scheduler.update(halted.id, { paused: true, pausedBy: 'halt' })
    ctx.scheduler.update(tried.id, { paused: true }) // to work on it: "Run now" until it is right
    for (let i = 0; i < 6; i++) await ctx.triggers.fireRoutine(tried.id, undefined, { manual: true })
    assert.deepEqual([row(ctx, tried.id).state, row(ctx, tried.id).pausedBy, row(ctx, tried.id).errStreak], ['paused', undefined, 0], 'failing by hand does not make it an automatic pause')
    assert.doesNotMatch(items(ctx).find((i) => i.id.includes(tried.id))!.summary, /[Pp]aused/)
    script(() => '')
    for (const r of [byHand, halted, again, tried]) {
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
    migrateRoutines(ctx) // the first start of this version
    script(() => { throw new ConfigError('No model is connected.') })
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    assert.equal(row(ctx, r.id).state, 'paused')
    script(() => '')
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    assert.equal(row(ctx, r.id).state, 'active')
    assert.ok(row(ctx, r.id).nextRunAt)
  })
})

test('a routine the owner paused in an older version stays paused, however often "Run now" failed there', async () => {
  await setup(async ({ ctx, main }) => {
    const r = daily(ctx, main)
    ctx.scheduler.put({ ...row(ctx, r.id), state: 'paused', errStreak: 6, lastResult: { at: 1, outcome: 'error', text: 'nope' } })
    migrateRoutines(ctx)
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    assert.deepEqual([row(ctx, r.id).lastResult?.outcome, row(ctx, r.id).state], ['quiet', 'paused'])
  })
})

// ---- while errors keep a routine off, a card says so, however its last "Run now" ended ----

const OFF = /Paused after repeated errors\./
const broken = async (ctx: Ctx, main: string, script: (f: () => string) => void, name = 'Brief') => {
  const r = ctx.scheduler.create(main, { name, prompt: 'brief me', cron: '0 9 * * *' })
  script(nope)
  for (let i = 0; i < 5; i++) await ctx.triggers.fireRoutine(r.id)
  assert.match(items(ctx)[0]!.summary, OFF)
  return r
}

for (const [name, how, title] of [
  ['fails on an outage', () => { throw blip() }, 'Brief did not run: the model could not be reached'],
  ['fails again', nope, 'Brief did not run: it failed'],
  ['runs into a spent plan', () => { throw new PlanStop('Claude plan limit reached.') }, 'Brief did not run: the Claude plan is out'],
] as [string, () => never, string][]) {
  test(`"Run now" on the card of a routine that errors paused ${name}: the new card still says it is paused`, async () => {
    await setup(async ({ ctx, main, script }) => {
      const r = await broken(ctx, main, script)
      script(how)
      await runNow(ctx, r.id)
      assert.deepEqual([row(ctx, r.id).state, row(ctx, r.id).nextRunAt], ['paused', null])
      assert.deepEqual(items(ctx).map((i) => i.title), [title])
      assert.match(items(ctx)[0]!.summary, OFF)
      assert.doesNotMatch(items(ctx)[0]!.summary, /again by itself/)
    })
  })
}

test('"Run now" on that card, then Stop, or while Tabs is stopped: a card still says it is paused, with no push', async () => {
  await setup(async ({ ctx, main, script, pushes }) => {
    const r = await broken(ctx, main, script)
    const n = pushes.length
    let release: (() => void) | undefined
    const real = ctx.loop.runIsolated
    ctx.loop.runIsolated = ((o: { onStopped: () => void }) => new Promise<string>((res) => { release = () => { o.onStopped(); res('') } })) as never
    assert.equal(await ctx.inbox.act(items(ctx)[0]!.id, 'run', { owner: true }), true)
    await waitFor(() => !!release)
    assert.equal(items(ctx).length, 0, 'none while it runs')
    release!()
    await waitFor(() => items(ctx).length > 0)
    const says = () => { assert.deepEqual([items(ctx).map((i) => i.title), row(ctx, r.id).state], [['Brief is still paused'], 'paused']); assert.match(items(ctx)[0]!.summary, OFF) }
    says()
    ctx.settings.setHalted(true)
    await runNow(ctx, r.id)
    await waitFor(() => items(ctx).length > 0)
    says()
    ctx.settings.setHalted(false)
    assert.equal(pushes.length, n, 'the owner is at the app')
    // Stopped from the Routines page: the card is still there, so there is no second one.
    release = undefined
    ctx.scheduler.runNow(r.id)
    await waitFor(() => !!release)
    release!()
    await waitFor(() => !ctx.triggers.busy(r.id))
    says()
    ctx.loop.runIsolated = real
    await ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
    assert.deepEqual(items(ctx).map((i) => [i.title, i.summary]), [['Brief did not run: it failed', 'nope Paused after repeated errors.']], 'a real failure takes its place')
    script(() => '')
    await runNow(ctx, r.id)
    assert.deepEqual([row(ctx, r.id).state, items(ctx).length], ['active', 0])
  })
})

test('a card several routines share names the one that is paused, also once the others are off it', async () => {
  await setup(async ({ ctx, main, script }) => {
    const off = await broken(ctx, main, script)
    const on = ctx.scheduler.create(main, { name: 'Digest', prompt: 'digest', cron: '0 9 * * *' })
    script(() => { throw blip() })
    await runNow(ctx, off.id)
    await ctx.triggers.fireRoutine(on.id)
    assert.match(items(ctx)[0]!.title, /^2 routines did not run/)
    assert.match(items(ctx)[0]!.summary, /Paused after repeated errors: Brief\./)
    script(() => '')
    await ctx.triggers.fireRoutine(on.id)
    assert.deepEqual(items(ctx).map((i) => i.summary), ['Still waiting: Brief. Paused after repeated errors.'])
  })
})

test('"Run now" that ends with an approval nobody answered did not do its work: the routine stays paused', async () => {
  await setup(async ({ ctx, main, script }) => {
    const r = await broken(ctx, main, script)
    ctx.loop.runIsolated = (async (o: { onExpired: (l: string[]) => void }) => { o.onExpired(['send the mail']); return '' }) as never
    await runNow(ctx, r.id)
    assert.equal(row(ctx, r.id).state, 'paused')
    assert.deepEqual(items(ctx).map((i) => i.title), ['Brief did not run: nobody answered an approval in time'])
    assert.match(items(ctx)[0]!.summary, OFF)
  })
})

/** The owner stops the run that `start` starts. */
const stopped = async (ctx: Ctx, start: () => Promise<unknown>) => {
  const real = ctx.loop.runIsolated
  ctx.loop.runIsolated = (async (o: { onStopped: () => void }) => { o.onStopped(); return '' }) as never
  await start()
  ctx.loop.runIsolated = real
}
/** Paused by errors, then "Run now" on its card and Stop. */
const stillPaused = async (ctx: Ctx, main: string, script: (f: () => string) => void) => {
  const r = await broken(ctx, main, script)
  await stopped(ctx, () => runNow(ctx, r.id))
  await waitFor(() => items(ctx).length > 0)
  assert.deepEqual(items(ctx).map((i) => i.title), ['Brief is still paused'])
  return r
}

for (const [name, fail, title] of [
  ['fails', nope, 'Brief did not run: it failed'],
  ['meets an outage', () => { throw blip() }, 'Brief did not run: the model could not be reached'],
] as [string, () => never, string][]) {
  test(`resumed by hand after "Run now" and Stop: no card says it is paused, and a next run that ${name} is news, with a push`, async () => {
    await setup(async ({ ctx, main, script, pushes }) => {
      const r = await stillPaused(ctx, main, script)
      const n = pushes.length
      ctx.scheduler.update(r.id, { paused: false })
      assert.deepEqual([row(ctx, r.id).state, items(ctx).length], ['active', 0])
      script(fail)
      await ctx.triggers.fireRoutine(r.id)
      assert.deepEqual([items(ctx).map((i) => i.title), pushes.length - n], [[title], 1])
      assert.doesNotMatch(items(ctx)[0]!.summary, /[Pp]aused|in a row/)
    })
  })
}

test('paused by hand after errors paused it: the "still paused" card goes too, and "Run now" does not bring it back', async () => {
  await setup(async ({ ctx, main, script }) => {
    const r = await stillPaused(ctx, main, script)
    ctx.scheduler.update(r.id, { name: 'Morning brief' })
    assert.equal(items(ctx).length, 1, 'a new name is no answer to it')
    ctx.scheduler.update(r.id, { paused: true })
    assert.equal(items(ctx).length, 0)
    await stopped(ctx, () => ctx.triggers.fireRoutine(r.id, undefined, { manual: true }))
    assert.deepEqual([row(ctx, r.id).state, items(ctx).length], ['paused', 0])
  })
})

test('resumed with its failure card still open: the card stays as it was, less the pause', async () => {
  await setup(async ({ ctx, main, script }) => {
    const r = await broken(ctx, main, script)
    assert.equal(items(ctx)[0]!.summary, 'nope Paused after repeated errors. (5 times in a row)')
    ctx.scheduler.update(r.id, { paused: false })
    assert.deepEqual(items(ctx).map((i) => [i.title, i.summary, i.actions?.map((a) => a.id)]), [['Brief did not run: it failed', 'nope (5 times in a row)', ['run']]])
  })
})

test('resumed while it is on a card several routines share: only the ones still paused are named', async () => {
  await setup(async ({ ctx, main, script }) => {
    const ids: string[] = []
    for (const name of ['Brief', 'St. Ives tides']) {
      ids.push((await broken(ctx, main, script, name)).id)
      script(() => { touch(ctx, ids.at(-1)!, 'gmail_send'); throw blip() })
      await runNow(ctx, ids.at(-1)!)
    }
    const says = () => items(ctx).map((i) => i.summary)
    assert.deepEqual(says(), [`Brief, St. Ives tides. socket hang up Paused after repeated errors: Brief, St. Ives tides. ${MAY_HAVE_ACTED}`])
    ctx.scheduler.update(ids[1]!, { paused: false })
    assert.deepEqual(says(), [`Brief, St. Ives tides. socket hang up Paused after repeated errors: Brief. ${MAY_HAVE_ACTED}`])
    ctx.scheduler.update(ids[0]!, { paused: false })
    assert.deepEqual(says(), [`Brief, St. Ives tides. socket hang up ${MAY_HAVE_ACTED}`])
  })
})

test('a shared card that says another routine is paused does not speak for this one', async () => {
  await setup(async ({ ctx, main, script }) => {
    const other = await broken(ctx, main, script, 'Digest')
    const r = daily(ctx, main)
    script(() => { throw blip() })
    await runNow(ctx, other.id)
    await ctx.triggers.fireRoutine(r.id) // on that card too, and still on
    script(nope)
    for (let i = 0; i < 5; i++) await ctx.triggers.fireRoutine(r.id)
    const own = items(ctx).find((i) => i.id.includes(r.id))!
    await stopped(ctx, async () => { await ctx.inbox.act(own.id, 'run', { owner: true }); await waitFor(() => !ctx.triggers.busy(r.id)) })
    await waitFor(() => items(ctx).length > 1)
    assert.deepEqual(items(ctx).map((i) => i.title).sort(), ['2 routines did not run: the model could not be reached', 'Brief is still paused'])
  })
})

test('"Run now" on a paused routine is not tried again by itself, so its card is up at once', async () => {
  await setup(async ({ ctx, main, runs, script }) => {
    const auto = await broken(ctx, main, script)
    const byHand = daily(ctx, main)
    ctx.scheduler.update(byHand.id, { paused: true })
    ctx.triggers.retryMs = 60_000
    script(() => { throw blip() })
    const n = runs()
    for (const r of [auto, byHand]) {
      void ctx.triggers.fireRoutine(r.id, undefined, { manual: true })
      await waitFor(() => !ctx.triggers.busy(r.id))
      assert.equal(holdOf(ctx, r.id), undefined)
    }
    assert.equal(runs() - n, 2)
    const card = items(ctx).find((i) => i.id.includes(':unreachable'))!
    assert.match(card.title, /^2 routines did not run: the model could not be reached/)
    assert.match(card.summary, /Paused after repeated errors: Brief\./)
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

test('restart: a routine that errors paused and no card speaks for gets one, once and with no push', async () => {
  await setup(async ({ ctx, r, script, pushes }) => {
    script(nope)
    for (let i = 0; i < 5; i++) { await fire(ctx, r.id); doneEvents(ctx, r.id, holdOf(ctx, r.id)?.events.map((e) => e.ref)) }
    await boot(ctx)
    assert.deepEqual(cards(ctx, r), ['failed'], 'its card already says so')
    ctx.inbox.retract(items(ctx)[0]!.id) // "Run now" was pressed, and the app closed during the run
    putRun(ctx, r.id, r.agentId, { id: 'cut', startedAt: 1, status: 'running' })
    const n = pushes.length
    for (let i = 0; i < 2; i++) {
      await boot(ctx)
      assert.deepEqual(items(ctx).map((i) => [i.title, i.summary]), [['Check mail is still paused', 'Paused after repeated errors.']])
    }
    assert.equal(pushes.length, n)
    ctx.scheduler.update(r.id, { paused: false })
    await boot(ctx)
    assert.equal(items(ctx).length, 0)
    // What a version that did not take the words back left on a routine that is on again.
    ctx.inbox.publish({ id: `routine-fail:${r.id}:failed`, pluginId: 'routines', agentId: r.agentId, kind: 'info', title: 'Check mail did not run: it failed', summary: 'nope Paused after repeated errors.', href: '', actionable: true, actions: [{ id: 'run', label: 'Run now' }] })
    await boot(ctx)
    assert.deepEqual(items(ctx).map((i) => i.summary), ['nope'])
  })
})

test('update: of the shared cards an older version could not close, the start leaves one while a routine still waits and none after', async () => {
  for (const waiting of [true, false]) {
    await setup(async ({ ctx, main, r }) => {
      const out = () => flag(ctx, ctx.triggers.notifier, r as never, 'plan', 'the Claude plan is out', 'It runs again at the reset.')
      for (let i = 0; i < 53; i++) { out(); clearFailures(ctx, r.id) }
      for (const e of ctx.tx.page(main, undefined, 3)) ctx.tx.update(e.entryId, { state: 'active', data: { ...(e.body as { data: object }).data, closed: undefined } } as never)
      assert.equal(items(ctx).length, 3)
      if (waiting) out()
      await boot(ctx)
      assert.equal(items(ctx).length, waiting ? 1 : 0)
      clearFailures(ctx, r.id)
      assert.equal(items(ctx).length, 0)
    })
  }
})

/** The Inbox of an older version: past a notice's first fifty cards it neither found nor closed one. Returns the update to this version. */
const oldInbox = (ctx: Ctx) => {
  const inbox = ctx.inbox as unknown as { cards: (id: string) => { last?: { entryId: string }; next: number } }
  const cardsNow = inbox.cards
  inbox.cards = (id) => { const c = cardsNow.call(inbox, id); return c.next > 50 ? { ...c, last: ctx.tx.get(`${c.last!.entryId.slice(0, 26)}-49`) } : c }
  return () => { inbox.cards = cardsNow }
}

test('update: a card of one routine that an older version could not close goes at the start once a run went well, and the next failure is news', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  type Run = (how: 'good' | 'bad' | 'unanswered', event?: string) => Promise<void>
  const cases: [string, (run: Run, ctx: Ctx, r: Routine) => unknown, string[]][] = [
    ['the last run was good', () => {}, []],
    ['the owner paused it since', (_run, ctx, r) => ctx.scheduler.update(r.id, { paused: true }), []],
    ['a run was skipped since', (_run, _ctx, r) => putRun(_ctx, r.id, r.agentId, { id: 'skip', startedAt: Date.now(), endedAt: Date.now(), status: 'skipped' }), []],
    ['so many were skipped since that no other run is on record', (_run, ctx, r) => { for (let i = 0; i < 60; i++) putRun(ctx, r.id, r.agentId, { id: `skip${i}`, startedAt: Date.now(), endedAt: Date.now(), status: 'skipped' }) }, []],
    ['it failed again', (run) => run('bad'), ['failed']],
    ['it failed again, and a run for another event was good', async (run) => { await run('bad', 'a'); await run('good', 'b') }, ['failed']],
    ['errors paused it, and a run by hand got no answer', async (run, ctx, r) => { for (let i = 0; i < 5; i++) await run('bad'); doneEvents(ctx, r.id, holdOf(ctx, r.id)!.events.map((e) => e.ref)); await run('unanswered') }, ['approval', 'failed']],
  ]
  for (const [name, since, left] of cases) {
    await setup(async ({ ctx, r, pushes }) => {
      const run: Run = async (how, event = '{}') => {
        t.mock.timers.tick(3_600_000) // past the hourly limit on runs
        ctx.loop.runIsolated = (async (o: { onExpired: (l: string[]) => void }) => { if (how === 'bad') throw new Error('nope'); if (how === 'unanswered') o.onExpired(['Send mail']); return '' }) as never
        await ctx.triggers.fireRoutine(r.id, { label: 'webhook', text: event }, { manual: true })
        t.mock.timers.tick(1000)
      }
      const update = oldInbox(ctx)
      for (let i = 0; i < 53; i++) { await run('bad'); await run('good') }
      assert.equal(items(ctx).length, 3, name)
      await since(run, ctx, r)
      update()
      for (let i = 0; i < 2; i++) await boot(ctx)
      assert.deepEqual(cards(ctx, r), left, name)
      if (left.length) return
      const told = pushes.length
      await run('bad')
      assert.deepEqual([pushes.length - told, items(ctx).map((i) => i.summary)], [1, ['nope']], name)
    })
  }
})

test('update: the shared card that stays names every routine still down, also those an older version forgot', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const cases: [string, [who: 'mail' | 'brief', how: 'good' | 'bad'][], title?: string][] = [
    ['both are down', [['mail', 'bad'], ['brief', 'bad']], '2 routines did not run: the model could not be reached'],
    ['the one it remembered is well again', [['mail', 'bad'], ['brief', 'bad'], ['brief', 'good']], 'Check mail did not run: the model could not be reached'],
    ['the one it forgot is well again', [['mail', 'bad'], ['brief', 'bad'], ['mail', 'good']], 'Brief did not run: the model could not be reached'],
    ['both are well again', [['mail', 'bad'], ['brief', 'bad'], ['mail', 'good'], ['brief', 'good']]],
  ]
  for (const [name, since, title] of cases) {
    await setup(async ({ ctx, main, r, script, pushes }) => {
      ctx.triggers.retryMs = 0
      const ids = { mail: r.id, brief: ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' }).id }
      const run = async (who: 'mail' | 'brief', how: 'good' | 'bad') => {
        t.mock.timers.tick(3_600_000) // past the hourly limit on runs
        script(() => { if (how === 'bad') throw blip(); return '' })
        await fire(ctx, ids[who])
      }
      const update = oldInbox(ctx)
      for (let i = 0; i < 53; i++) { await run('mail', 'bad'); await run('mail', 'good') }
      for (const [who, how] of since) await run(who, how)
      assert.equal(items(ctx).length, 5, `${name}: none of them could be closed`)
      update()
      const told = pushes.length
      for (let i = 0; i < 2; i++) await boot(ctx)
      assert.deepEqual(items(ctx).map((i) => i.title), title ? [title] : [], name)
      assert.equal(pushes.length, told, `${name}: no news`)
      await run('brief', 'good')
      assert.equal(items(ctx).length, title && !title.startsWith('Brief') ? 1 : 0, name)
      await run('mail', 'good')
      assert.equal(items(ctx).length, 0, name)
    })
  }
})

test('update: a forgotten routine that may have sent something keeps its warning on the shared card', async () => {
  await setup(async ({ ctx, main, r }) => {
    const brief = ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
    const out = (x: Routine, acted = false) => flag(ctx, ctx.triggers.notifier, x as never, 'unreachable', 'the model could not be reached', 'socket hang up', { acted })
    const update = oldInbox(ctx)
    for (let i = 0; i < 53; i++) { out(r); clearFailures(ctx, r.id) }
    out(r, true)
    out(brief)
    update()
    await boot(ctx)
    const [card] = items(ctx)
    assert.deepEqual([items(ctx).length, card!.summary], [1, `Still waiting: Brief, Check mail. ${MAY_HAVE_ACTED}`])
    assert.deepEqual(card!.actions!.map((a) => a.label), ['Run again'])
  })
})

type Worn = { ctx: Ctx; pushes: string[]; rs: Routine[]; run: (r: Routine, how: 'good' | 'bad' | Error, event?: string) => Promise<void>; /** A button of the newest open card. */ press: (action: 'run' | 'dismiss') => Promise<void>; /** The update and two starts: the titles of the cards then, and how many pushes it took. */ start: () => Promise<[string[], number]> }
/** An older version past its fifty shared cards: each outage from here on puts up a card of its own, and only the last routine is remembered. Runs are an hour apart (the test mocks Date). */
const worn = (t: TestContext, names: (string | object)[], fn: (c: Worn) => Promise<void>) => setup(async ({ ctx, main, r, script, pushes }) => {
  ctx.triggers.retryMs = 0
  const rs = names.map((x) => ctx.scheduler.create(main, { prompt: 'x', trigger: { kind: 'webhook' }, ...(typeof x === 'string' ? { name: x } : x) } as never))
  const update = oldInbox(ctx)
  for (const [why, reason] of [['unreachable', 'the model could not be reached'], ['provider', 'the model provider is not set up']] as const) {
    for (let i = 0; i < 50; i++) { flag(ctx, ctx.triggers.notifier, r as never, why, reason, ''); clearFailures(ctx, r.id) }
  }
  ctx.scheduler.remove(r.id)
  assert.equal(items(ctx).length, 0)
  await fn({
    ctx, pushes, rs,
    run: async (x, how, event) => {
      t.mock.timers.tick(3_600_000) // past the hourly limit on runs
      script(() => { if (how !== 'good') throw how === 'bad' ? blip() : how; return '' })
      await ctx.triggers.fireRoutine(x.id, event ? { label: 'webhook', text: event } : undefined)
    },
    press: async (action) => {
      t.mock.timers.tick(1000)
      script(() => '')
      await runWidgetAction(ctx, items(ctx)[0]!.href.split('entry=')[1]!, 'act', { action }, { kind: 'owner' })
      await waitFor(() => rs.every((x) => !ctx.triggers.busy(x.id)))
    },
    start: async () => {
      t.mock.timers.tick(1000)
      update()
      const told = pushes.length
      for (let i = 0; i < 2; i++) await boot(ctx)
      return [items(ctx).map((i) => i.title), pushes.length - told]
    },
  })
})
const LONG = 'Summarize every unread message from the project mailing lists and send me the three that need an answer today'

test('update: the shared card that stays says what went wrong, whatever the names on it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const [reached, setUp] = ['the model could not be reached', 'the model provider is not set up']
  const cases: [names: string[], error: () => Error, reason: string][] = [
    [['Check mail', 'Brief', 'Watch: GitHub releases'], blip, reached],
    [['Check: invoices', 'Follow up: call the bank'], blip, reached],
    [['Why the backup did not run: a report', 'Say why it did not run: twice'], blip, reached],
    [['Check mail', LONG.slice(0, 90)], blip, reached], // its title is cut in the reason
    [['Check mail', LONG], blip, reached], // and here before it
    [[LONG, `${LONG.slice(0, 90)}.`], blip, reached], // no title has it
    [['Check mail', LONG], () => new ConfigError('no key'), setUp],
    [[LONG, `${LONG.slice(0, 90)}.`], () => new ConfigError('no key'), 'the model provider could not be used'],
  ]
  for (const [names, error, reason] of cases) {
    await worn(t, names, async ({ ctx, rs, run, start }) => {
      for (const r of rs) await run(r, error())
      assert.deepEqual(await start(), [[`${names.length} routines did not run: ${reason}`], 0], names.join())
      for (const [i, r] of [...rs].reverse().entries()) {
        await run(r, 'good')
        const left = names.length - 1 - i
        assert.deepEqual(items(ctx).map((c) => c.title), left ? [left > 1 ? `${left} routines did not run: ${reason}` : clean(`${names[0]} did not run: ${reason}`, 120)] : [], names.join())
      }
    })
  }
  const refused = () => new ProviderError('Anthropic', 401, 'no')
  await worn(t, ['Check mail', 'Brief'], async ({ rs: [mail, brief], run, start }) => {
    await run(mail!, new ConfigError('no key'))
    await run(brief!, refused())
    await run(brief!, 'good')
    assert.deepEqual(await start(), [[`Check mail did not run: ${setUp}`], 0], 'not what was wrong with a routine that is well again')
  })
  await worn(t, ['Brief', LONG.slice(0, 90), LONG], async ({ rs: [brief, a, b], run, start }) => {
    await run(brief!, new ConfigError('no key'))
    await run(brief!, 'good')
    for (const r of [a!, b!]) await run(r, refused())
    assert.deepEqual(await start(), [['2 routines did not run: the model provider could not be used'], 0], 'nor here')
  })
})

test('update: a routine that is down keeps a card when the only one open is not the newest', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const once = { name: 'Call the bank', trigger: { kind: 'once', at: Date.now() + 90 * 86_400_000 } }
  await worn(t, [once, 'Brief'], async ({ ctx, rs: [bank, brief], run, press, start }) => {
    await run(bank!, 'bad')
    await run(brief!, 'bad')
    await press('run') // Brief is well again: its card, the newest, is closed
    assert.deepEqual([items(ctx).length, ctx.scheduler.get(bank!.id)!.state], [1, 'done'])
    assert.deepEqual(await start(), [['Call the bank did not run: the model could not be reached'], 0])
        await press('run') // the only way to have it
    assert.deepEqual([items(ctx).length, ctx.scheduler.get(bank!.id)!.lastResult?.outcome], [0, 'quiet'])
  })
  await worn(t, ['Check mail', 'Brief'], async ({ ctx, rs: [mail, brief], run, press, start }) => {
    await run(mail!, 'bad')
    await run(brief!, 'bad')
    await run(mail!, 'good')
    await press('run')
    assert.equal(items(ctx).length, 1, 'the older version could not close it')
    assert.deepEqual(await start(), [[], 0], 'both are well')
  })
  for (const down of [true, false]) {
    await worn(t, ['Check mail'], async ({ ctx, rs: [mail], run, start }) => {
      const helper = ctx.agents.create({ name: 'Helper' }).id
      const brief = ctx.scheduler.create(helper, { name: 'Brief', prompt: 'x', trigger: { kind: 'webhook' } } as never)
      await run(mail!, 'bad')
      await run(brief, 'bad')
      if (!down) await run(mail!, 'good')
      // As the app deletes a Bot: the newest card goes with its chat.
      ctx.scheduler.remove(brief.id)
      await ctx.plugins.get('routines')!.onAgentDelete!(ctx, helper)
      ctx.agents.remove(helper)
      assert.equal(items(ctx).length, 1)
      assert.deepEqual(await start(), [down ? ['Check mail did not run: the model could not be reached'] : [], 0])
      await run(mail!, 'good')
      assert.equal(items(ctx).length, 0)
    })
  }
})

test('update: a forgotten routine is found by the name as the card shows it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  // The last three: the title is cut right after, in and before the words that follow the name.
  for (const name of ['Check  mail', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} Family mail', `Check with ghp_${'a1'.repeat(18)}`, 'x'.repeat(106), 'x'.repeat(107), 'x'.repeat(130)]) {
    await worn(t, [name, 'Brief'], async ({ ctx, rs: [odd, brief], run, start }) => {
      await run(odd!, 'bad')
      await run(brief!, 'bad')
      assert.deepEqual(await start(), [['2 routines did not run: the model could not be reached'], 0], name)
      await run(brief!, 'good')
      assert.equal(items(ctx).length, 1, name)
      await run(odd!, 'good')
      assert.equal(items(ctx).length, 0, name)
    })
  }
})

test('update: an event that still waits stays on the shared card after a later good run, and is not told again', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const brief = 'Brief did not run: the model could not be reached'
  const cases: [string, (c: Worn, mail: Routine) => unknown, string[]][] = [
    ['another event went well', (c, mail) => c.run(mail, 'good', 'b'), ['2 routines did not run: the model could not be reached']],
    ['it went well; the one that waits now has a card of its own', async (c, mail) => { await c.run(mail, 'good', 'a'); await c.run(mail, new Error('nope'), 'b') }, ['Check mail did not run: it failed', brief]],
    ['it went well; the one that waits now was cut off as the app closed', async (c, mail) => { await c.run(mail, 'good', 'a'); keepEvent(c.ctx, mail.id, mail.agentId, { label: 'webhook', text: 'b' }); putRun(c.ctx, mail.id, mail.agentId, { id: 'cut', startedAt: Date.now(), status: 'running' }) }, ['Check mail did not run: the app closed while it ran', brief]],
  ]
  for (const [name, since, titles] of cases) {
    await worn(t, ['Check mail', 'Brief'], async (c) => {
      const [mail, other] = c.rs as [Routine, Routine]
      await c.run(mail, 'bad', 'a')
      await c.run(other, 'bad')
      await since(c, mail)
      assert.equal(holdOf(c.ctx, mail.id)?.events.length, 1, name)
      const [left, told] = await c.start()
      assert.deepEqual([left.sort(), told], [titles.sort(), titles.some((x) => x.includes('closed')) ? 1 : 0], name)
      assert.equal(holdOf(c.ctx, mail.id)?.events.length, 1, name)
    })
  }
})

test('update: an event the start runs by itself puts no routine that is well on the card of an old outage', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const stopping = async (c: Worn, mail: Routine) => { // it came in as the app stopped for the update
    c.ctx.boot.quiet = true
    await c.run(mail, 'good', 'b')
    c.ctx.boot.quiet = false
    assert.equal(holdOf(c.ctx, mail.id)?.events[0]?.kept, true)
  }
  const cases: [string, (c: Worn, mail: Routine) => unknown, runs: number, titles: string[]][] = [
    ['its run goes well', stopping, 1, []],
    ['its run fails', async (c, mail) => { await stopping(c, mail); c.ctx.loop.runIsolated = (async () => nope()) as never }, 1, ['Check mail did not run: it failed']],
    ['the app was killed as a retry waited', (c, mail) => { keepEvent(c.ctx, mail.id, mail.agentId, { label: 'webhook', text: 'b' }); setResume(c.ctx, mail.id, mail.agentId, Date.now() + 60_000) }, 0, []],
    ['the routine is paused, so nothing runs it', async (c, mail) => { await stopping(c, mail); c.ctx.scheduler.update(mail.id, { paused: true }) }, 0, ['Check mail did not run: the model could not be reached']],
  ]
  for (const [name, since, runs, titles] of cases) {
    await worn(t, ['Check mail', 'Brief'], async (c) => {
      const [mail, brief] = c.rs as [Routine, Routine]
      await c.run(mail, 'bad', 'a')
      await c.run(brief, 'bad')
      await c.run(mail, 'good', 'a')
      await c.run(brief, 'good')
      await since(c, mail)
      const { ctx } = c, does = ctx.loop.runIsolated, seen: string[][] = []
      ctx.loop.runIsolated = ((o) => { seen.push(items(ctx).map((i) => i.title)); return does(o) }) as typeof does
      const [left] = await c.start()
      assert.deepEqual([seen, left], [Array(runs).fill([]), titles], name)
    })
  }
})

test('update: of two routines with one name, the shared card names the one that is down', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  type Step = (c: Worn, a: Routine, b: Routine) => unknown
  const other: Step = (c) => c.run(c.rs[2]!, 'bad')
  const log = (c: Worn, r: Routine, status: RunRec['status'], summary: string) => putRun(c.ctx, r.id, r.agentId, { id: `${status}-${Date.now()}`, startedAt: Date.now(), endedAt: Date.now(), status, summary })
  const skips = (c: Worn, r: Routine) => { for (let i = 0; i < 55; i++) { t.mock.timers.tick(900_000); log(c, r, 'skipped', 'Skipped: the gate script did not pass') } }
  const outage = async (c: Worn, r: Routine) => { await c.run(r, 'bad'); await other(c, r, r); await c.run(r, 'good'); await c.run(c.rs[2]!, 'good') } // and Brief is the one remembered
  const hourly = (c: Worn, r: Routine) => { for (let i = 0; i < 50; i++) { t.mock.timers.tick(3_600_000); log(c, r, 'ok', 'Ran, nothing to report') } }
  const stopped = (c: Worn, r: Routine) => { t.mock.timers.tick(3_600_000); log(c, r, 'skipped', 'Stopped') }
  const cases: [string, Step[], down: ('a' | 'b' | 'brief')[]][] = [
    ['it failed last', [(c, a) => c.run(a, 'bad'), (c, _a, b) => c.run(b, 'bad'), (c, a) => c.run(a, 'good'), (c, _a, b) => c.run(b, 'bad')], ['b']],
    ['another failed after it', [(c, a) => c.run(a, 'bad'), (c, _a, b) => c.run(b, 'bad'), (c, a) => c.run(a, 'good'), (c, _a, b) => c.run(b, 'bad'), (c, _a, b) => c.run(b, 'bad'), other], ['b', 'brief']],
    ['more often than the record of runs is long', [(c, a) => c.run(a, 'bad'), other, (c, a) => c.run(a, 'good'), async (c, _a, b) => { for (let i = 0; i < 55; i++) await c.run(b, 'bad') }, other], ['b', 'brief']],
    ['the owner dismissed the card of the other', [(c, a) => c.run(a, 'bad', 'a'), (c) => c.press('dismiss'), (c, _a, b) => c.run(b, 'bad'), other], ['b', 'brief']],
    ['both are, since the same moment', [async (c, a, b) => { await c.run(a, 'bad'); await c.ctx.triggers.fireRoutine(b.id) }, other], ['a', 'b', 'brief']],
    ['its failed run is off the record, pushed out by skips', [(c, _a, b) => c.run(b, 'bad'), other, (c, a) => c.run(a, 'good'), (c) => c.run(c.rs[2]!, 'good'), (c, _a, b) => skips(c, b)], ['b']],
    ['so are those of both', [(c, a) => c.run(a, 'bad'), (c, _a, b) => c.run(b, 'bad'), other, (c, a) => skips(c, a), (c, _a, b) => skips(c, b)], ['a', 'b', 'brief']],
    ['none is: a gate script filled the record of one', [(c, _a, b) => outage(c, b), (c, _a, b) => skips(c, b), (c, a) => c.run(a, 'good')], []],
    ['none is: the last run of one was stopped', [(c, _a, b) => outage(c, b), (c, _a, b) => hourly(c, b), (c, a) => c.run(a, 'good'), (c, _a, b) => stopped(c, b)], []],
    ['none is: the last run of one failed for its own reason', [(c, _a, b) => outage(c, b), (c, _a, b) => hourly(c, b), (c, _a, b) => c.run(b, new Error('nope'))], []],
    ['none is: the other was stopped long after', [(c, a) => outage(c, a), (c, _a, b) => outage(c, b), (c, _a, b) => hourly(c, b), (c, a) => stopped(c, a)], []],
    ['none is: the other had nothing to do that minute', [(c, a) => outage(c, a), async (c, a, b) => { await c.run(b, 'bad'); log(c, a, 'skipped', 'Skipped: the gate script did not pass') }, other, (c, _a, b) => c.run(b, 'good'), (c) => c.run(c.rs[2]!, 'good'), (c, _a, b) => hourly(c, b)], []],
  ]
  for (const [name, steps, down] of cases) {
    await worn(t, ['Check mail', 'Check mail', 'Brief'], async (c) => {
      const [a, b, brief] = c.rs as [Routine, Routine, Routine]
      for (const step of steps) await step(c, a, b)
      await c.start()
      const shared = () => items(c.ctx).filter((i) => i.id === 'routine-fail:all:unreachable').map((i) => i.title)
      assert.deepEqual(shared(), down.length ? [`${down.length > 1 ? `${down.length} routines` : 'Check mail'} did not run: the model could not be reached`] : [], name)
      assert.deepEqual(Object.keys(JSON.parse(kvGet(c.ctx.db, 'routinefail:all:unreachable')!)).sort(), down.map((x) => ({ a, b, brief })[x].id).sort(), name)
      for (const x of down) await c.run({ a, b, brief }[x], 'good')
      assert.deepEqual(shared(), [], name)
    })
  }
})

test('update: of two routines with one name, a card about a plan that was out goes to the one it skipped', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await setup(async ({ ctx, main, r }) => {
    const [twin, brief] = ['Check mail', 'Brief'].map((name) => ctx.scheduler.create(main, { name, prompt: 'x', trigger: { kind: 'webhook' } } as never)) as [Routine, Routine]
    const out = (x: Routine) => flag(ctx, ctx.triggers.notifier, x as never, 'plan', 'the Claude plan is out', 'It runs again at the reset.')
    const log = (x: Routine, status: RunRec['status']) => putRun(ctx, x.id, main, { id: `${x.id}-${Date.now()}`, startedAt: Date.now(), endedAt: Date.now(), status })
    const update = oldInbox(ctx)
    for (let i = 0; i < 50; i++) { out(r); clearFailures(ctx, r.id) }
    for (const x of [r, twin, brief]) { t.mock.timers.tick(3_600_000); out(x); log(x, 'skipped') }
    t.mock.timers.tick(3_600_000)
    log(r, 'ok'); clearFailures(ctx, r.id)
    update()
    await boot(ctx)
    assert.deepEqual(items(ctx).map((i) => i.title), ['2 routines did not run: the Claude plan is out'])
    assert.deepEqual(Object.keys(JSON.parse(kvGet(ctx.db, 'routinefail:all:plan')!)).sort(), [twin.id, brief.id].sort())
  })
})

test('update: a routine whose card the owner dismissed is not named again', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  for (const times of [1, 2]) {
    await worn(t, ['Check mail', 'Brief'], async ({ ctx, rs: [mail, brief], run, press, start }) => {
      for (let i = 0; i < 2; i++) await run(mail!, 'bad')
      for (let i = 0; i < times; i++) await run(brief!, 'bad', 'a')
      await press('dismiss')
      assert.deepEqual(await start(), [['Check mail did not run: the model could not be reached'], 0])
      assert.equal(items(ctx)[0]!.summary, 'Still waiting: Check mail.')
    })
  }
})

test('restart: an event that waited behind a run gets its card, unless a card names its routine already', async () => {
  for (const named of [false, true]) {
    await setup(async ({ ctx, main, r, pushes }) => {
      const brief = ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
      const out = (x: Routine) => flag(ctx, ctx.triggers.notifier, x as never, 'unreachable', 'the model could not be reached', 'socket hang up')
      out(brief)
      if (named) out(r)
      keepEvent(ctx, r.id, main, { label: 'webhook', text: '{}' })
      const told = pushes.length
      for (let i = 0; i < 2; i++) await boot(ctx)
      assert.deepEqual([cards(ctx, r), pushes.length - told], named ? [[], 0] : [['cut'], 1])
      assert.equal(holdOf(ctx, r.id)?.events.length, 1)
    })
  }
})

test('update: a card an older version could not close hides no waiting event', async () => {
  await setup(async ({ ctx, main, r, pushes }) => {
    const brief = ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
    const update = oldInbox(ctx)
    for (let i = 0; i < 53; i++) { flag(ctx, ctx.triggers.notifier, brief as never, 'unreachable', 'the model could not be reached', 'socket hang up'); clearFailures(ctx, brief.id) }
    assert.equal(items(ctx).length, 3)
    keepEvent(ctx, r.id, main, { label: 'webhook', text: '{}' })
    update()
    const told = pushes.length
    await boot(ctx)
    assert.deepEqual([items(ctx).map((i) => i.title), pushes.length - told], [['Check mail did not run: the app closed first'], 1])
  })
})

test('restart: a card that still holds stays, also when an earlier or a half-done run is on record as good', async () => {
  await setup(async ({ ctx, main, r }) => {
    const daily = ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' })
    await ctx.triggers.fireRoutine(daily.id)
    await new Promise((res) => setTimeout(res, 5))
    ctx.triggers.missed(ctx.scheduler.get(daily.id) as Stored)
    ctx.loop.runIsolated = (async (o: { onExpired: (l: string[]) => void }) => { o.onExpired(['Send mail']); return '' }) as never
    for (let i = 0; i < 2; i++) { await fire(ctx, r.id); await new Promise((res) => setTimeout(res, 5)) }
    await boot(ctx)
    assert.deepEqual([cards(ctx, daily), cards(ctx, r)], [['missed'], ['approval']])
  })
})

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
