import assert from 'node:assert/strict'
import { test } from 'node:test'
import { USAGE_FEATURES } from '@boathouse/protocol'
import { usageRangeReport } from './index.js'
import { featureGroup, foldRows, isBackground, normalize, rangeDays } from './range.js'
import { makeCtx } from '../../testutil.js'

test('every raw source maps to one feature, and main vs background follows it', () => {
  const cases: [string, string, boolean][] = [
    ['user', 'chat', false], ['voice', 'voice', false], ['tts', 'voice', false], ['routine', 'routines', false], ['heartbeat', 'routines', false],
    ['agent', 'workers', false], ['claude-code', 'code', false], ['thread-title', 'titles', true], ['optmem', 'memory', true], ['memory-capture', 'memory', true],
    ['reviewer', 'checks', true], ['triage', 'checks', true], ['mystery', 'other', true],
  ]
  for (const [src, feat, bg] of cases) { assert.equal(featureGroup(src), feat, src); assert.equal(isBackground(src), bg, src) }
  for (const src of ['user', 'x', 'memory', 'stt']) assert.ok((USAGE_FEATURES as readonly string[]).includes(featureGroup(src)))
})

test('periods and the one before them', () => {
  assert.deepEqual(rangeDays('today', '2026-11-12'), { from: '2026-11-12', to: '2026-11-12', prevFrom: '2026-11-11', prevTo: '2026-11-11' })
  assert.deepEqual(rangeDays('7d', '2026-11-12'), { from: '2026-11-06', to: '2026-11-12', prevFrom: '2026-10-30', prevTo: '2026-11-05' })
  assert.deepEqual(rangeDays('30d', '2026-03-01'), { from: '2026-01-31', to: '2026-03-01', prevFrom: '2026-01-01', prevTo: '2026-01-30' })
  assert.deepEqual(rangeDays('month', '2026-11-12'), { from: '2026-11-01', to: '2026-11-12', prevFrom: '2026-10-01', prevTo: '2026-10-12' })
})

test('fold: buckets, top model, main/background split, plan calls are included', () => {
  const r = (bucket: string, agent_id: string, source: string, model: string, billing: 'api_key' | 'subscription' | 'local', n: number, usd: number) => ({ bucket, agent_id, source, model, billing, n, usd, tokens: 10 })
  const f = foldRows([
    r('d1', 'a', 'user', 'openai:gpt-6.1-sol', 'api_key', 2, 3),
    r('d1', 'a', 'thread-title', 'anthropic:claude-haiku-5', 'api_key', 1, 0.5),
    r('d2', 'b', 'user', 'openai:gpt-6.1-sol', 'subscription', 4, 0),
  ], ['d1', 'd2', 'd3'])
  assert.equal(f.total, 3.5); assert.equal(f.calls, 7)
  assert.deepEqual(f.buckets.map((b) => b.usd), [3.5, 0, 0]); assert.equal(f.buckets[0]!.byBot.a, 3.5)
  assert.equal(f.bots[0]!.id, 'a'); assert.equal(f.bots[0]!.topModel, 'openai:gpt-6.1-sol')
  const sonnet = f.models.find((m) => m.model.endsWith('gpt-6.1-sol'))!
  assert.equal(sonnet.mainUsd, 3); assert.equal(sonnet.backgroundUsd, 0)
  assert.equal(f.models.find((m) => m.model.endsWith('haiku-5'))!.backgroundUsd, 0.5)
  const plan = f.routes.find((x) => x.route === 'chatgpt_plan')!
  assert.deepEqual([plan.included, plan.calls, plan.usd], [true, 4, 0])
  assert.equal(f.features[0]!.key, 'chat')
})

test('rangeReport reads the ledger: today by hour, previous period totals', () => {
  const { ctx } = makeCtx({ async stream() { throw new Error('no') }, async review() { return { verdict: 'allow', reason: '' } as never } } as never)
  const tok = (n: number) => ({ input: n, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
  ctx.usage.now = () => Date.parse('2026-11-11T12:00:00Z')
  ctx.usage.record({ agentId: 'a', source: 'user', model: 'openai:gpt-6.1-sol', tokens: tok(1e6) })
  ctx.usage.now = () => Date.parse('2026-11-12T12:30:00Z')
  ctx.usage.record({ agentId: 'a', source: 'user', model: 'openai:gpt-6.1-sol', tokens: tok(2e6) })
  const rep = usageRangeReport(ctx, 'today')
  assert.equal(rep.buckets.length, 24)
  assert.ok(rep.total > rep.prevTotal && rep.prevTotal > 0, `${rep.total} vs ${rep.prevTotal}`)
  assert.equal(rep.buckets.filter((b) => b.usd > 0).length, 1)
  assert.equal(usageRangeReport(ctx, '7d').buckets.length, 7)
  assert.equal(usageRangeReport(ctx, 'month').calls, 2)
})

test('fold: cache hit rate and savings', () => {
  const f = foldRows([{ bucket: 'd1', agent_id: 'a', source: 'user', model: 'openai:gpt-6.1-sol', billing: 'api_key', n: 1, usd: 1, tokens: 1e6, inp: 250_000, cr: 750_000, cw: 0 }], ['d1'])
  assert.equal(f.cache.hitRate, 0.75)
  assert.ok(f.cache.savedUsd > 0)
  assert.equal(foldRows([], []).cache.hitRate, 0)
})

test('hourly bars over 7 days, tier split, aliases, filter and re-pricing of $0 paid rows', () => {
  const { ctx } = makeCtx({ async stream() { throw new Error('no') }, async review() { return { verdict: 'allow', reason: '' } as never } } as never)
  const tok = (n: number) => ({ input: n, output: n, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
  ctx.usage.now = () => Date.parse('2026-11-10T09:15:00Z')
  ctx.usage.record({ agentId: 'a', source: 'codex', model: 'openai:gpt-6.1-sol', tokens: tok(1e6), tier: 'fast' })
  ctx.usage.record({ agentId: 'a', source: 'user', model: 'openai:gpt-6.1-sol', tokens: tok(1e6) })
  ctx.usage.now = () => Date.parse('2026-11-12T12:30:00Z')
  const rep = usageRangeReport(ctx, '7d', 'hour')
  assert.equal(rep.granularity, 'hour'); assert.equal(rep.buckets.length, 7 * 24)
  assert.equal(rep.buckets.filter((b) => b.usd > 0).length, 1); assert.ok(rep.buckets.find((b) => b.usd > 0)!.tokens > 0)
  assert.deepEqual(rep.speed.map((s) => s.key), ['standard', 'fast']); assert.equal(rep.speed[1]!.calls, 1)
  assert.ok(rep.costByType.input > 0 && rep.costByType.output > 0)
  assert.equal(usageRangeReport(ctx, '90d', 'hour').granularity, 'day') // 90 days is always daily
  const rows = [{ bucket: 'd', agent_id: 'a', source: 'user', model: 'openai:old', billing: 'api_key' as const, n: 1, usd: 0, tokens: 2e6, inp: 1e6, out: 1e6 }, { bucket: 'd', agent_id: 'a', source: 'user', model: 'openai:gpt-6.1-sol', billing: 'api_key' as const, n: 1, usd: 1, tokens: 10 }]
  const cfg = { priceOverrides: {}, aliases: { 'openai:old': 'openai:gpt-6.1-sol' }, filter: { mode: 'off' as const, models: [] }, retentionDays: 90 }
  assert.deepEqual(normalize(rows, cfg).map((r) => r.model), ['openai:gpt-6.1-sol', 'openai:gpt-6.1-sol'])
  assert.equal(normalize(rows, { ...cfg, aliases: {}, filter: { mode: 'exclude', models: ['openai:old'] } }).length, 1)
  assert.equal(normalize(rows, { ...cfg, aliases: {}, filter: { mode: 'include', models: ['openai:old'] } }).length, 1)
})

test('a Usage price override prices a model, retention prunes per-call history', () => {
  const { ctx } = makeCtx({ async stream() { throw new Error('no') }, async review() { return { verdict: 'allow', reason: '' } as never } } as never)
  ctx.settings.put({ usageConfig: { priceOverrides: { 'openai:mystery': { in: 2, out: 4 } } } }, 'owner')
  assert.equal(ctx.usage.record({ model: 'openai:mystery', tokens: { input: 1e6, output: 1e6, cacheRead: 0, cacheWrite: 0, serverTools: 0 } }), 6)
  ctx.settings.put({ usageConfig: { priceOverrides: {} } }, 'owner')
  assert.equal(ctx.usage.record({ model: 'openai:mystery', tokens: { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } }), 0)
  assert.throws(() => ctx.settings.put({ usageConfig: { aliases: { a: 'b', b: 'c' } } }, 'owner'))
  const old = ctx.usage.now() - 200 * 86_400_000
  ctx.db.prepare('UPDATE usage_calls SET at=? WHERE rowid=1').run(old)
  ctx.settings.put({ usageConfig: { retentionDays: 0 } }, 'owner'); ctx.usage.prune()
  assert.equal((ctx.db.prepare('SELECT COUNT(*) AS n FROM usage_calls').get() as { n: number }).n, 2)
  ctx.settings.put({ usageConfig: { retentionDays: 30 } }, 'owner'); ctx.usage.prune()
  assert.equal((ctx.db.prepare('SELECT COUNT(*) AS n FROM usage_calls').get() as { n: number }).n, 1)
})

test('routes: a route is included only while every row is plan billing; one api_key row shows its dollars (either order)', () => {
  const r = (source: string, model: string, billing: 'api_key' | 'subscription', usd: number) => ({ bucket: 'd1', agent_id: 'a', source, model, billing, n: 1, usd, tokens: 10 })
  const a = foldRows([r('codex', 'openai:gpt-5.4', 'subscription', 0), r('codex', 'openai:gpt-5.4', 'api_key', 2.5)], ['d1'])
  const b = foldRows([r('codex', 'openai:gpt-5.4', 'api_key', 2.5), r('codex', 'openai:gpt-5.4', 'subscription', 0)], ['d1'])
  for (const f of [a, b]) { const ro = f.routes.find((x) => x.route === 'codex')!; assert.equal(ro.included, false); assert.equal(ro.usd, 2.5) }
  const cc = foldRows([r('claude-code', 'claude-opus-5-5', 'api_key', 3)], ['d1'])
  const c = cc.routes[0]!
  assert.deepEqual([c.included, c.usd], [false, 3])
  const plan = foldRows([r('claude-code', 'claude-opus-5-5', 'subscription', 0), r('claude-code', 'claude-opus-5-5', 'subscription', 0)], ['d1'])
  assert.equal(plan.routes[0]!.included, true)
})

test('ctxindex summaries count as Memory, in the background', () => {
  assert.equal(featureGroup('ctxindex'), 'memory')
  assert.equal(isBackground('ctxindex'), true)
})
