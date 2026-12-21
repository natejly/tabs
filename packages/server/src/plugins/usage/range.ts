import { USAGE_FEATURES, resolveTimezone } from '@boathouse/protocol'
import { DEFAULT_USAGE_CONFIG } from '@boathouse/protocol'
import type { BillingSource, UsageConfig, UsageFeature, UsageRange, UsageRangeBucket, UsageRangeResponse } from '@boathouse/protocol'
import type { DB } from '../../db.js'
import { priceOf } from '../../providers/models.js'
import { dayOf, estimateUsd, isPriced, payerOf } from '../../usage.js'

/** Raw ledger `source` -> the feature the Usage page shows. The ONE place this mapping lives. */
export function featureGroup(source: string): UsageFeature {
  if (source === 'thread-title') return 'titles'
  if (source === 'reviewer' || source === 'triage' || source === 'browser' || source === 'cc-approval' || source === 'auto-mode' || source === 'steer_ack') return 'checks' // helper calls on the Background model
  if (source === 'voice' || source === 'voice-end' || source === 'stt' || source === 'tts' || source === 'realtime') return 'voice'
  if (source === 'routine' || source === 'task' || source === 'heartbeat' || source === 'proactive' || source === 'wake') return 'routines'
  if (source === 'agent' || source === 'worker' || source === 'crew-floor' || source === 'crew-novelty' || source === 'main-router') return 'workers'
  if (source === 'claude-code' || source === 'codex' || source === 'cursor' || source === 'grok') return 'code'
  if (source.startsWith('memory') || source === 'ctxindex' || source === 'optmem' || source === 'retrieval' || source === 'embeddings' || source === 'ctxtree' || source === 'compaction' || source === 'summary') return 'memory'
  if (source === 'user') return 'chat'
  return 'other'
}

/** Main = the model a Bot works with (chat, routines, workers, code, voice); background = helper calls (titles, memory, checks, anything unknown). */
export const isBackground = (source: string): boolean => {
  const f = featureGroup(source)
  return f === 'memory' || f === 'titles' || f === 'checks' || f === 'other'
}

const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)

/** The period and the one before it, as inclusive local days. This month = month so far; its previous period is the same number of days from the 1st of last month. */
export function rangeDays(range: UsageRange, today: string): { from: string; to: string; prevFrom: string; prevTo: string } {
  if (range === 'month') {
    const from = `${today.slice(0, 8)}01`
    const prevFrom = `${addDays(from, -1).slice(0, 8)}01`
    return { from, to: today, prevFrom, prevTo: addDays(prevFrom, daysBetween(from, today)) }
  }
  const n = range === 'today' ? 1 : range === '7d' ? 7 : range === '30d' ? 30 : 90
  return { from: addDays(today, 1 - n), to: today, prevFrom: addDays(today, 1 - 2 * n), prevTo: addDays(today, -n) }
}

interface Row { bucket: string; agent_id: string; source: string; model: string; billing: BillingSource; n: number; usd: number; tokens: number; inp?: number; out?: number; cr?: number; cw?: number; tier?: string }
const isPlan = (billing: BillingSource) => billing === 'subscription'

/**
 * The Usage page's three views of the ledger, applied at report time (history is never rewritten): a paid row recorded at $0 before its model had a price
 * is priced now; an alias model id folds into its target; the include/exclude filter then keeps or drops the final model id.
 */
export function normalize(rows: Row[], cfg: UsageConfig = DEFAULT_USAGE_CONFIG): Row[] {
  const { aliases, filter } = cfg
  const keep = (m: string) => filter.mode === 'off' || filter.models.length === 0 || filter.models.includes(m) === (filter.mode === 'include')
  return rows.flatMap((r) => {
    const usd = r.usd === 0 && r.tokens > 0 && r.billing === 'api_key' && isPriced(r.model) ? estimateUsd(r.model, { input: r.inp ?? 0, output: r.out ?? 0, cacheRead: r.cr ?? 0, cacheWrite: r.cw ?? 0, serverTools: 0 }) : r.usd
    const model = aliases[r.model] ?? r.model
    return keep(model) ? [{ ...r, model, usd }] : []
  })
}

/** Pure fold of ledger rows into the report body (tested without a database). */
export function foldRows(rows: Row[], keys: string[]): Pick<UsageRangeResponse, 'total' | 'calls' | 'cache' | 'costByType' | 'speed' | 'buckets' | 'bots' | 'models' | 'features' | 'routes' | 'unpriced'> {
  const buckets = new Map<string, UsageRangeBucket>(keys.map((k) => [k, { key: k, usd: 0, byBot: {}, tokens: 0, tokensByBot: {} }]))
  const speed = new Map<string, { key: string; usd: number; calls: number; tokens: number }>()
  const costByType = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const bots = new Map<string, { id: string; usd: number; calls: number; models: Map<string, number> }>()
  const models = new Map<string, UsageRangeResponse['models'][number]>()
  const feats = new Map<UsageFeature, { key: UsageFeature; usd: number; calls: number }>()
  const routes = new Map<string, { route: string; usd: number; calls: number; included: boolean }>()
  let total = 0, calls = 0, unpriced = false
  const cache = { input: 0, cacheRead: 0, cacheWrite: 0, hitRate: 0, savedUsd: 0 }
  for (const r of rows) {
    cache.input += r.inp ?? 0; cache.cacheRead += r.cr ?? 0; cache.cacheWrite += r.cw ?? 0
    const pr = r.cr ? priceOf(r.model) : undefined // a cache read bills at pr.cr x the input rate: the rest is saved
    if (pr && !isPlan(r.billing)) cache.savedUsd += (r.cr! * (1 - pr.cr) * pr.in) / 1e6
    total += r.usd; calls += r.n
    const sp = speed.get(r.tier || 'standard') ?? { key: r.tier || 'standard', usd: 0, calls: 0, tokens: 0 }
    sp.usd += r.usd; sp.calls += r.n; sp.tokens += r.tokens; speed.set(sp.key, sp)
    const pc = r.usd > 0 && !isPlan(r.billing) ? priceOf(r.model) : undefined // the split follows the rate card; a long-context surcharge is not apportioned
    if (pc) { costByType.input += ((r.inp ?? 0) * pc.in) / 1e6; costByType.output += ((r.out ?? 0) * pc.out) / 1e6; costByType.cacheRead += ((r.cr ?? 0) * pc.cr * pc.in) / 1e6; costByType.cacheWrite += ((r.cw ?? 0) * pc.cw * pc.in) / 1e6 }
    if (!isPlan(r.billing) && r.billing !== 'local' && r.usd === 0 && r.tokens > 0 && !isPriced(r.model)) unpriced = true
    const b = buckets.get(r.bucket)
    if (b) { b.usd += r.usd; b.byBot[r.agent_id] = (b.byBot[r.agent_id] ?? 0) + r.usd; b.tokens += r.tokens; b.tokensByBot[r.agent_id] = (b.tokensByBot[r.agent_id] ?? 0) + r.tokens }
    const bot = bots.get(r.agent_id) ?? { id: r.agent_id, usd: 0, calls: 0, models: new Map() }
    bot.usd += r.usd; bot.calls += r.n; bot.models.set(r.model, (bot.models.get(r.model) ?? 0) + r.usd + r.n * 1e-9); bots.set(r.agent_id, bot)
    const m = models.get(r.model) ?? { model: r.model, usd: 0, calls: 0, mainUsd: 0, backgroundUsd: 0, mainCalls: 0, backgroundCalls: 0 }
    m.usd += r.usd; m.calls += r.n
    if (isBackground(r.source)) { m.backgroundUsd += r.usd; m.backgroundCalls += r.n } else { m.mainUsd += r.usd; m.mainCalls += r.n }
    models.set(r.model, m)
    const f = featureGroup(r.source)
    const fe = feats.get(f) ?? { key: f, usd: 0, calls: 0 }
    fe.usd += r.usd; fe.calls += r.n; feats.set(f, fe)
    const route = payerOf(r.billing, r.model, r.source)
    const ro = routes.get(route) ?? { route, usd: 0, calls: 0, included: true }
    ro.usd += r.usd; ro.calls += r.n; ro.included = ro.included && isPlan(r.billing) // included only while every row of the route is plan billing: one api_key row shows its dollars
    routes.set(route, ro)
  }
  const bySpend = <T extends { usd: number; calls: number }>(a: T[]) => a.sort((x, y) => y.usd - x.usd || y.calls - x.calls)
  return {
    total, calls, unpriced,
    costByType, speed: [...speed.values()].sort((x, y) => (x.key === 'standard' ? -1 : 0) - (y.key === 'standard' ? -1 : 0) || y.usd - x.usd),
    cache: { ...cache, hitRate: cache.input + cache.cacheRead > 0 ? cache.cacheRead / (cache.input + cache.cacheRead) : 0 },
    buckets: [...buckets.values()],
    bots: bySpend([...bots.values()].map((b) => ({ id: b.id, usd: b.usd, calls: b.calls, topModel: [...b.models].sort((x, y) => y[1] - x[1])[0]?.[0] }))),
    models: bySpend([...models.values()]),
    features: [...feats.values()].sort((x, y) => y.usd - x.usd || USAGE_FEATURES.indexOf(x.key) - USAGE_FEATURES.indexOf(y.key)),
    routes: bySpend([...routes.values()]),
  }
}

const hourOf = (ms: number, tz: string): string => {
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(ms) } catch { return String(new Date(ms).getUTCHours()).padStart(2, '0') }
}

/** Usage page report: the period's spend by day (by hour for Today, or when `granularity` is 'hour' up to 30 days), Bot, model, feature and payer, plus the previous period's totals. Reads the per-call ledger (retention in settings, 90 days by default). */
export function rangeReport(db: DB, o: { range: UsageRange; now: number; timezone: string; granularity?: 'hour' | 'day'; config?: UsageConfig }): UsageRangeResponse {
  const tz = resolveTimezone(o.timezone)
  const today = dayOf(o.now, tz)
  const d = rangeDays(o.range, today)
  const cfg = o.config ?? DEFAULT_USAGE_CONFIG
  const hourly = o.range === 'today' || (o.granularity === 'hour' && o.range !== '90d')
  // The previous period goes through the same alias, filter and pricing as this one, so the change compares like with like.
  const prevRows = normalize(db.prepare('SELECT model, billing, COUNT(*) AS n, SUM(usd) AS usd, SUM(input+output+cache_read+cache_write) AS tokens, SUM(input) AS inp, SUM(output) AS out, SUM(cache_read) AS cr, SUM(cache_write) AS cw FROM usage_calls WHERE day>=? AND day<=? GROUP BY model, billing').all(d.prevFrom, d.prevTo).map((r) => ({ bucket: '', agent_id: '', source: '', ...(r as object) }) as Row), cfg)
  const prev = { n: prevRows.reduce((a, r) => a + r.n, 0), usd: prevRows.reduce((a, r) => a + r.usd, 0) }
  let rows: Row[]
  let keys: string[]
  if (hourly) {
    const days = daysBetween(d.from, d.to) + 1
    keys = Array.from({ length: days * 24 }, (_, i) => `${addDays(d.from, Math.floor(i / 24))}T${String(i % 24).padStart(2, '0')}`)
    rows = (db.prepare('SELECT at, day, agent_id, source, model, billing, tier, usd, input, output, cache_read, cache_write, input+output+cache_read+cache_write AS tokens FROM usage_calls WHERE day>=? AND day<=?').all(d.from, d.to) as { at: number; day: string; agent_id: string; source: string; model: string; billing: BillingSource; tier: string; usd: number; tokens: number; input: number; output: number; cache_read: number; cache_write: number }[])
      .map((r) => ({ bucket: `${r.day}T${hourOf(r.at, tz)}`, agent_id: r.agent_id, source: r.source, model: r.model, billing: r.billing, tier: r.tier, n: 1, usd: r.usd, tokens: r.tokens, inp: r.input, out: r.output, cr: r.cache_read, cw: r.cache_write }))
  } else {
    keys = Array.from({ length: daysBetween(d.from, d.to) + 1 }, (_, i) => addDays(d.from, i))
    rows = db.prepare(`SELECT day AS bucket, agent_id, source, model, billing, tier, COUNT(*) AS n, SUM(usd) AS usd, SUM(input+output+cache_read+cache_write) AS tokens, SUM(input) AS inp, SUM(output) AS out, SUM(cache_read) AS cr, SUM(cache_write) AS cw
      FROM usage_calls WHERE day>=? AND day<=? GROUP BY day, agent_id, source, model, billing, tier`).all(d.from, d.to) as Row[]
  }
  return { range: o.range, granularity: hourly ? 'hour' : 'day', ...d, prevTotal: prev.usd, prevCalls: prev.n, ...foldRows(normalize(rows, cfg), keys) }
}
