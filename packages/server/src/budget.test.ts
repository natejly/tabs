import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { BetaMessage, ClaudeClient, TurnRequest } from './claude.js'
import { net, resetPushLimits, saveConfig } from './plugins/notify/push.js'
import { makeCtx } from './testutil.js'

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
const SONNET = 'anthropic:claude-sonnet-5-5'
const SOL = 'openai:gpt-6.1-sol'
/** Record `n` dollars (at $2 per 1M input tokens). */
const spend = (ctx: ReturnType<typeof makeCtx>['ctx'], n: number, model = SONNET, source = 'user') =>
  ctx.usage.record({ agentId: '', source, model, tokens: { input: (n / 2) * 1e6, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } })

const real = net.fetch
let calls: { url: string; init: RequestInit }[] = []
beforeEach(() => { calls = []; resetPushLimits(); net.fetch = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return new Response('ok') } })
afterEach(() => { net.fetch = real })
const flush = () => new Promise((r) => setTimeout(r, 20))

test('provider bucket: an openai cap refuses openai, anthropic still runs', async () => {
  const inner = new Metered()
  const { ctx, cleanup } = makeCtx(inner)
  try {
    const a = ctx.agents.ensureMain()
    ctx.settings.put({ budget: { dailyUsdPerBot: 100, dailyUsdTotal: 100, perProvider: { openai: 3 }, ntfy: false } })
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
    ctx.settings.put({ budget: { dailyUsdTotal: 100, perFeature: { 'claude-code': 3 }, ntfy: false } })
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
    ctx.settings.put({ budget: { dailyUsdTotal: 10, hardStop: false } })
    spend(ctx, 12)
    assert.equal(ctx.usage.check(ctx.agents.ensureMain().id, { source: 'user', model: SONNET }), undefined)
    assert.deepEqual(ctx.usage.alerts().filter((x) => x.key === 'total').map((x) => x.pct), [100])
  } finally { cleanup() }
})

test('alerts: 50 / 80 / 100 fire once each, the highest crossed per call', () => {
  const { ctx, cleanup } = makeCtx(new Metered())
  try {
    ctx.usage.onRecord = undefined // alerts() polled by hand
    ctx.settings.put({ budget: { dailyUsdTotal: 10 } })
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
    ctx.settings.put({ budget: { dailyUsdTotal: 10, dailyUsdPerBot: 1000 } })
    spend(ctx, 5)
    await flush()
    assert.ok(ctx.audit.list().some((e) => e.kind === 'budget_alert' && e.data.key === 'total' && e.data.pct === 50))
    const item = ctx.inbox.list().find((i) => i.id.startsWith('budget:total:'))
    assert.match(item!.summary, /50%/)
    assert.equal(calls.length, 1)
    assert.ok(calls[0]!.url.endsWith('/budget-test-topic'))
    assert.match(String(calls[0]!.init.body), /50%/)

    ctx.settings.put({ budget: { ntfy: false } })
    spend(ctx, 3) // 80%
    await flush()
    assert.equal(calls.length, 1)
    assert.ok(ctx.audit.list().some((e) => e.kind === 'budget_alert' && e.data.pct === 80))
  } finally { cleanup() }
})
