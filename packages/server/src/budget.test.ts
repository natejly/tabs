import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { BetaMessage, ClaudeClient, TurnRequest } from './claude.js'
import { net, resetPushLimits, saveConfig } from './plugins/notify/push.js'
import { makeCtx as baseCtx, priceModel } from './testutil.js'

const SONNET = 'claude-cli:claude-sonnet-5-5'
/** makeCtx with the stand-in model metered at $2 per 1M input tokens: only a metered call can reach a dollar cap now. */
const makeCtx: typeof baseCtx = (...a) => { const r = baseCtx(...a); priceModel(r.ctx, SONNET, 2, 10); return r }

/** Every call reports 1M input tokens = $2.00 on sonnet and on gpt-6.1-sol. */
class Metered implements ClaudeClient {
  calls = 0
  async stream(req: TurnRequest) {
    this.calls++
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content: [], stop_reason: 'end_turn', usage: { input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as unknown as BetaMessage
  }
  async review() { return { verdict: 'allow', reason: '' } as never }
}
const req = (agentId: string, model: string, source: TurnRequest['source'] = 'user'): TurnRequest => ({ model, system: [], messages: [], tools: [], effort: 'low', agentId, source })
const h = { handlers: { start() {}, delta() {} } }
const SOL = 'openai:gpt-6.1-sol'
/** Record `n` dollars (at $2 per 1M input tokens). */
const spend = (ctx: ReturnType<typeof makeCtx>['ctx'], n: number, model = SONNET, source = 'user') =>
  ctx.usage.record({ agentId: '', source, model, tokens: { input: (n / 2) * 1e6, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } })

const real = net.fetch
let calls: { url: string; init: RequestInit }[] = []
beforeEach(() => { calls = []; resetPushLimits(); net.fetch = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return new Response('ok') } })
afterEach(() => { net.fetch = real })
const flush = () => new Promise((r) => setTimeout(r, 20))

test('provider bucket: an openai cap refuses openai, the Claude plan model still runs', async () => {
  const inner = new Metered()
  const { ctx, cleanup } = makeCtx(inner)
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ budget: { dailyUsdPerBot: 100, dailyUsdTotal: 100, perProvider: { openai: 3 }, ntfy: false } }, 'owner')
    await ctx.claude.stream(req(a.id, SOL), h.handlers)
    await ctx.claude.stream(req(a.id, SOL), h.handlers) // $4 of $3: check is before the call
    assert.equal(ctx.usage.spentToday().perProvider.openai, 4)
    await assert.rejects(ctx.claude.stream(req(a.id, SOL), h.handlers), /Daily openai spend limit reached \(\$4\.00 of \$3\.00\)/)
    await ctx.claude.stream(req(a.id, SONNET), h.handlers)
    assert.equal(inner.calls, 3)
    assert.equal(ctx.usage.isPaused(a.id), false) // provider refusals never pause a Bot
    assert.ok(ctx.audit.list().some((e) => e.kind === 'budget_refusal' && e.data.scope === 'provider' && e.data.key === 'provider:openai'))
  } finally { cleanup() }
})

test('feature bucket: claude-code spend lands in its feature and a cap refuses it', () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ budget: { dailyUsdTotal: 100, perFeature: { 'claude-code': 3 }, ntfy: false } }, 'owner')
    spend(ctx, 4, SONNET, 'claude-code')
    assert.equal(ctx.usage.spentToday().perFeature['claude-code'], 4)
    assert.equal(ctx.usage.check(a.id, { source: 'user', model: SONNET }), undefined)
    const over = ctx.usage.check(a.id, { source: 'claude-code', model: SONNET })
    assert.equal(over?.scope, 'feature')
    assert.equal(over?.key, 'feature:claude-code')
  } finally { cleanup() }
})

test('hardStop off: check never refuses but alerts still reach 100', () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    ctx.usage.onRecord = undefined // alerts() polled by hand
    ctx.settings.put({ budget: { dailyUsdTotal: 10, hardStop: false } }, 'owner')
    spend(ctx, 12)
    assert.equal(ctx.usage.check(ctx.agents.ensureMain().id, { source: 'user', model: SONNET }), undefined)
    assert.deepEqual(ctx.usage.alerts().filter((x) => x.key === 'total').map((x) => x.pct), [100])
  } finally { cleanup() }
})

test('alerts: 50 / 80 / 100 fire once each, the highest crossed per call', () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    ctx.usage.onRecord = undefined // alerts() polled by hand
    ctx.settings.put({ budget: { dailyUsdTotal: 10 } }, 'owner')
    const pcts = () => ctx.usage.alerts().filter((x) => x.key === 'total').map((x) => x.pct)
    spend(ctx, 4); assert.deepEqual(pcts(), [])
    spend(ctx, 1); assert.deepEqual(pcts(), [50])
    assert.deepEqual(pcts(), [])
    spend(ctx, 4); assert.deepEqual(pcts(), [80])
    spend(ctx, 3); assert.deepEqual(pcts(), [100])
    assert.deepEqual(pcts(), [])
  } finally { cleanup() }
})

test('wireBudgetAlerts: audit + inbox + one ntfy push; none when ntfy is off', async () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    saveConfig(ctx, { topic: 'budget-test-topic' })
    ctx.settings.put({ budget: { dailyUsdTotal: 10, dailyUsdPerBot: 1000 } }, 'owner')
    spend(ctx, 5)
    await flush()
    assert.ok(ctx.audit.list().some((e) => e.kind === 'budget_alert' && e.data.key === 'total' && e.data.pct === 50))
    const item = ctx.inbox.list().find((i) => i.id.startsWith('budget:total:'))
    assert.match(item!.summary, /50%/)
    assert.equal(calls.length, 1)
    assert.ok(calls[0]!.url.endsWith('/budget-test-topic'))
    assert.match(String(calls[0]!.init.body), /50%/)

    ctx.settings.put({ budget: { ntfy: false } }, 'owner')
    spend(ctx, 3) // 80%
    await flush()
    assert.equal(calls.length, 1)
    assert.ok(ctx.audit.list().some((e) => e.kind === 'budget_alert' && e.data.pct === 80))
  } finally { cleanup() }
})

const sw = (ctx: ReturnType<typeof makeCtx>['ctx']) => ({ agentId: ctx.agents.ensureMain().id, opts: { source: 'user', model: SONNET } })

test('a cap of 0 means off for total and per-bot', () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    const { agentId, opts } = sw(ctx)
    ctx.settings.put({ budget: { dailyUsdTotal: 0, dailyUsdPerBot: 0 } }, 'owner')
    ctx.usage.record({ agentId, source: 'user', model: SONNET, tokens: { input: 5e6, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } })
    assert.equal(ctx.usage.check(agentId, opts), undefined)
    ctx.settings.put({ budget: { dailyUsdTotal: 1 } }, 'owner')
    assert.equal(ctx.usage.check(agentId, opts)?.scope, 'total')
  } finally { cleanup() }
})

test('check order total, bot, provider, feature; only total/bot pause routines', async () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    const { agentId, opts } = sw(ctx)
    spend(ctx, 10) // anonymous spend: total, provider and feature all over
    ctx.usage.record({ agentId, source: 'user', model: SONNET, tokens: { input: 5e6, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } }) // $10 for the Bot
    const caps = (b: object) => ctx.settings.put({ budget: b }, 'owner')
    caps({ dailyUsdTotal: 5, dailyUsdPerBot: 5, perProvider: { 'claude-cli': 5 }, perFeature: { chat: 5 } })
    assert.equal(ctx.usage.check(agentId, opts)?.scope, 'total')
    caps({ dailyUsdTotal: 0 })
    assert.equal(ctx.usage.check(agentId, opts)?.scope, 'bot')
    caps({ dailyUsdPerBot: 0 })
    assert.equal(ctx.usage.check(agentId, opts)?.scope, 'provider')
    caps({ perProvider: {} })
    assert.equal(ctx.usage.check(agentId, opts)?.scope, 'feature')
    // pausing: provider/feature refusals through the real client never pause
    const inner = new Metered()
    const c2 = makeCtx(inner)
    try {
      const a = c2.ctx.agents.ensureMain()
      c2.ctx.settings.put({ budget: { dailyUsdTotal: 0, dailyUsdPerBot: 0, perFeature: { routines: 1 } } }, 'owner')
      spend(c2.ctx, 2, SONNET, 'routine')
      await assert.rejects(c2.ctx.claude.stream(req(a.id, SONNET, 'routine'), h.handlers), /routines spend limit/)
      assert.equal(c2.ctx.usage.isPaused(a.id), false)
      c2.ctx.settings.put({ budget: { dailyUsdTotal: 1 } }, 'owner')
      await assert.rejects(c2.ctx.claude.stream(req(a.id, SONNET, 'routine'), h.handlers), /Daily spend limit/)
      assert.equal(c2.ctx.usage.isPaused(a.id), true)
    } finally { c2.cleanup() }
  } finally { cleanup() }
})

test('a budget refusal pauses no routine; the next day runs and a reminder is never blocked (A12)', async () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    const a = ctx.agents.ensureMain()
    const cron = ctx.scheduler.create(a.id, { name: 'Morning brief', prompt: 'brief me', cron: '0 9 * * *' })
    const rem = ctx.scheduler.create(a.id, { name: 'Reminder: pills', prompt: 'Reminder', reminder: 'Take pills', cron: '0 21 * * *' })
    ctx.settings.put({ budget: { dailyUsdTotal: 1, ntfy: false } }, 'owner')
    spend(ctx, 2)
    await assert.rejects(ctx.claude.stream(req(a.id, SONNET), h.handlers), /Daily spend limit/)
    assert.equal(ctx.scheduler.get(cron.id)!.state, 'active')
    assert.equal(ctx.scheduler.get(rem.id)!.state, 'active')
    // still paused today: the run is skipped and recorded, the reminder still fires
    await ctx.triggers.fireRoutine(cron.id)
    assert.equal(ctx.scheduler.get(cron.id)!.lastResult?.text, 'skipped (budget)')
    await ctx.triggers.fireRoutine(rem.id)
    assert.equal(ctx.scheduler.get(rem.id)!.lastResult?.text, 'Take pills')
    // next day
    ctx.usage.clearPauses()
    ctx.settings.put({ budget: { dailyUsdTotal: 1000, ntfy: false } }, 'owner')
    await ctx.triggers.fireRoutine(cron.id)
    assert.equal(ctx.scheduler.get(cron.id)!.runs, 1)
  } finally { cleanup() }
})

test('featureOf source map', async () => {
  const { featureOf } = await import('@boathouse/protocol')
  const want: Record<string, string> = { user: 'chat', routine: 'routines', task: 'tasks', heartbeat: 'heartbeat', agent: 'agents', 'crew-floor': 'agents', 'crew-novelty': 'agents', 'claude-code': 'claude-code', whatever: 'background' }
  for (const [s, f] of Object.entries(want)) assert.equal(featureOf(s), f, s)
})

test('crossing 100% posts a fresh budget notice with the new percentage', async () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    ctx.settings.put({ budget: { dailyUsdTotal: 10, dailyUsdPerBot: 1000, ntfy: false } }, 'owner')
    const find = () => ctx.inbox.list().filter((i) => i.id.startsWith('budget:total:'))
    spend(ctx, 5)
    await flush()
    assert.match(find()[0]!.summary, /50%/)
    spend(ctx, 6)
    await flush()
    assert.equal(find().length, 1)
    assert.match(find()[0]!.summary, /100%/)
  } finally { cleanup() }
})

test('raising a cap mid-day lets alerts fire again', () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    ctx.usage.onRecord = undefined
    ctx.settings.put({ budget: { dailyUsdTotal: 10 } }, 'owner')
    const pcts = () => ctx.usage.alerts().filter((x) => x.key === 'total').map((x) => x.pct)
    spend(ctx, 10); assert.deepEqual(pcts(), [100])
    ctx.settings.put({ budget: { dailyUsdTotal: 20 } }, 'owner')
    assert.deepEqual(pcts(), [50])
  } finally { cleanup() }
})

test('A7: a heartbeat is skipped while a cap is reached', async () => {
  const inner = new Metered()
  const { ctx, cleanup } = makeCtx(inner)
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ budget: { dailyUsdPerBot: 100, dailyUsdTotal: 3, ntfy: false } }, 'owner')
    spend(ctx, 4)
    await ctx.loop.heartbeat(a.id)
    assert.equal(inner.calls, 0)
    assert.ok(ctx.audit.list().some((e) => e.kind === 'heartbeat' && e.data.result === 'skipped_budget'))
  } finally { cleanup() }
})
