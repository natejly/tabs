// Spending limits were removed: no amount of money stops, pauses or warns anywhere. These tests hold that, and that data and clients from before still work.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import type { BetaMessage, ClaudeClient, TurnRequest } from './claude.js'
import { loadConfig } from './config.js'
import { createCtx, recover } from './ctx.js'
import { kvGet, kvSet } from './db.js'
import { net, resetPushLimits, saveConfig } from './plugins/notify/push.js'
import { FakeClaude, makeCtx, priceModel, text } from './testutil.js'

const SONNET = 'claude-cli:claude-sonnet-5-5'
/** Every setting a limit could have, as an older version stored it, set to a cent. */
const OLD = {
  budget: { dailyUsdPerBot: 0.01, dailyUsdTotal: 0.01, perProvider: { 'claude-cli': 0.01, openai: 0.01 }, perFeature: { chat: 0.01, routines: 0.01, heartbeat: 0.01, tasks: 0.01, agents: 0.01, 'claude-code': 0.01, background: 0.01 }, hardStop: true, ntfy: false },
  crew: { costCapUsd: 0.01, botHourlyUsd: 0.01, botGlobalHourlyUsd: 0.01, concierge: 'off' },
}
/** Every call reports 1M input tokens. */
class Metered implements ClaudeClient {
  calls = 0
  async stream(req: TurnRequest) {
    this.calls++
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content: [], stop_reason: 'end_turn', usage: { input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } as unknown as BetaMessage
  }
  async review() { return { verdict: 'allow', reason: '' } as never }
}
const h = { start() {}, delta() {} }
const req = (agentId: string, source: TurnRequest['source']): TurnRequest => ({ model: SONNET, system: [], messages: [], tools: [], effort: 'low', agentId, source })

const real = net.fetch
let pushes = 0
beforeEach(() => { pushes = 0; resetPushLimits(); net.fetch = async () => { pushes++; return new Response('ok') } })
afterEach(() => { net.fetch = real })

test('no amount spent stops a call or tells the owner, whatever the source', async () => {
  const inner = new Metered()
  const { ctx, cleanup } = makeCtx(inner)
  try {
    priceModel(ctx, SONNET, 1000, 1000)
    saveConfig(ctx, { topic: 'limits-test-topic' })
    const a = ctx.agents.ensureMain().id
    ctx.settings.put(OLD as never, 'owner')
    ctx.settings.put({ budget: { ntfy: true } }, 'owner')
    const sources = ['user', 'routine', 'task', 'heartbeat', 'agent', 'claude-code', 'other'] as TurnRequest['source'][]
    for (const s of sources) await ctx.claude.stream(req(a, s), h)
    assert.equal(inner.calls, sources.length)
    assert.equal(ctx.usage.spentToday().total, 1000 * sources.length)
    assert.equal(ctx.usage.isPaused(a), false)
    await new Promise((r) => setTimeout(r, 20))
    assert.deepEqual(ctx.audit.list().filter((e) => /budget/.test(e.kind)), [])
    assert.deepEqual([ctx.inbox.list().filter((i) => /budget|spend/i.test(`${i.id} ${i.title}`)).length, pushes], [0, 0])
  } finally { cleanup() }
})

test('a data folder with a limit that was already reached: after the update the Bot answers, and its routine and check-in run', async () => {
  const claude = new FakeClaude(Array.from({ length: 6 }, () => [text('Here I am.')]))
  const first = makeCtx(claude)
  const id = first.ctx.agents.ensureMain().id
  const routine = first.ctx.scheduler.create(id, { name: 'Brief', prompt: 'brief me', cron: '0 9 * * *' }).id
  priceModel(first.ctx, SONNET, 2, 10)
  first.ctx.usage.record({ agentId: id, source: 'user', model: SONNET, tokens: { input: 50_000_000, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } })
  // what the older version left: the limits in the settings, and "paused for today" flags for this Bot and for all of them
  kvSet(first.ctx.db, 'settings', JSON.stringify({ ...JSON.parse(kvGet(first.ctx.db, 'settings')!), ...OLD }))
  const day = first.ctx.usage.today()
  kvSet(first.ctx.db, 'budgetPaused', JSON.stringify({ [id]: `${day}|daily`, '': `${day}|daily` }))
  first.ctx.tasks.stop(); first.ctx.plugins.stop(); first.ctx.scheduler.stop(); first.ctx.db.close()

  const ctx = createCtx({ claude, cfg: loadConfig({}, first.root), plugins: [], slotDefaults: { retrieval: 'keyword' } as never })
  try {
    await recover(ctx)
    assert.ok(ctx.usage.spentToday().total >= 100, 'what was spent is still counted')
    assert.deepEqual([ctx.settings.get().budget, ctx.settings.get().crew], [{ ntfy: false }, { concierge: 'off' }])
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'are you there?' })
    await ctx.loop.idle(id)
    assert.ok(ctx.tx.page(id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'Here I am.'))
    await ctx.triggers.fireRoutine(routine)
    assert.equal(ctx.scheduler.get(routine)!.runs, 1)
    assert.doesNotMatch(ctx.scheduler.get(routine)!.lastResult?.text ?? '', /skipped/)
    const n = claude.calls.length
    await ctx.loop.heartbeat(id)
    await ctx.loop.idle(id)
    assert.ok(claude.calls.length > n)
    // a write from the new version drops the old members for good
    ctx.settings.put({ theme: 'dark' }, 'owner')
    assert.doesNotMatch(kvGet(ctx.db, 'settings')!, /dailyUsd|hardStop|costCapUsd|botHourlyUsd|botGlobalHourlyUsd/)
  } finally { ctx.tasks.stop(); ctx.plugins.stop(); ctx.scheduler.stop(); first.cleanup() }
})

test('an organization profile that still names limits: they are ignored and lock nothing; its phone alerts switch still counts', () => {
  const env = process.env.BOATHOUSE_MANAGED_PLIST
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const file = path.join(root, 'managed.json')
  const boot = (v: object) => {
    fs.writeFileSync(file, JSON.stringify(v))
    process.env.BOATHOUSE_MANAGED_PLIST = file
    return createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, path.join(root, `r${Math.random()}`)), plugins: [], slotDefaults: { retrieval: 'keyword' } as never })
  }
  try {
    const only = boot({ budget: { dailyUsdTotal: 1, hardStop: true }, crew: { costCapUsd: 1 } })
    assert.deepEqual(Object.keys(only.settings.managed.values), [])
    only.settings.put({ budget: { ntfy: false }, crew: { concierge: 'auto' } }, 'owner')
    assert.deepEqual([only.settings.get().budget, only.settings.get().crew], [{ ntfy: false }, { concierge: 'auto' }])
    only.db.close()
    const both = boot({ budget: { dailyUsdTotal: 1, ntfy: false } })
    assert.deepEqual(both.settings.managed.values, { budget: { ntfy: false } })
    assert.throws(() => both.settings.put({ budget: { ntfy: true } }, 'owner'))
    both.db.close()
  } finally {
    if (env === undefined) delete process.env.BOATHOUSE_MANAGED_PLIST
    else process.env.BOATHOUSE_MANAGED_PLIST = env
    void ctx; cleanup()
  }
})

test('featureOf source map', async () => {
  const { featureOf } = await import('@boathouse/protocol')
  const want: Record<string, string> = { user: 'chat', routine: 'routines', task: 'tasks', heartbeat: 'heartbeat', agent: 'agents', 'crew-floor': 'agents', 'crew-novelty': 'agents', 'claude-code': 'claude-code', whatever: 'background' }
  for (const [s, f] of Object.entries(want)) assert.equal(featureOf(s), f, s)
})
