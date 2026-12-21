import { SETTINGS_PATHS } from '@boathouse/protocol'
import { BUDGET_ALERT_PCTS, featureOf, resolveTimezone } from '@boathouse/protocol'
import type { BillingSource, BudgetFeature, PayReason, ProviderId, UsageBreakdownRow, UsageGroup, Settings, UsageResponse, UsageRow } from '@boathouse/protocol'
import type { BetaMessage } from './claude.js'
import { kvGet, kvSet, type DB } from './db.js'
import { FALLBACK_PRICE, isCliChat, priceOf, providerOf } from './providers/models.js'

const WEB_REQUEST_USD = 0.01 // server tool uses (web search/fetch), per request

export interface Tokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  serverTools: number
}

/** Unknown models cost $0 (tokens are still recorded); `isPriced` tells the UI to show "—". `capped` charges them FALLBACK_PRICE: used only by cap accounting (spentToday), never the recorded cost. */
export function estimateUsd(model: string, t: Tokens, capped = false): number {
  const base = priceOf(model) ?? (capped ? FALLBACK_PRICE : undefined)
  // ponytail: `t` is one call everywhere except Claude Code's per-result totals, which can cross `over` as a sum and price high; pass per-call tokens there if that ever matters
  const p = base?.long && t.input + t.cacheRead + t.cacheWrite > base.long.over ? { ...base, ...base.long } : base
  return p ? ((t.input + t.cacheRead * p.cr + t.cacheWrite * p.cw) * p.in + t.output * p.out) / 1e6 + t.serverTools * WEB_REQUEST_USD : 0
}
export const isPriced = (model: string): boolean => !!priceOf(model)
/** A row recorded at $0 with tokens was recorded before its model had a price, whatever `priceOf` says today (history is never rewritten). */
const rowPriced = (model: string, usd: number, tokens: number): boolean => isPriced(model) && !(usd === 0 && tokens > 0)

/** Read the SDK's `message.usage` (absent on test fakes -> zeros). */
export function tokensOf(m: Pick<BetaMessage, 'usage'> | undefined): Tokens {
  const u = m?.usage as Partial<BetaMessage['usage']> | undefined
  return {
    input: u?.input_tokens ?? 0,
    output: u?.output_tokens ?? 0,
    cacheRead: u?.cache_read_input_tokens ?? 0,
    cacheWrite: u?.cache_creation_input_tokens ?? 0,
    serverTools: (u?.server_tool_use?.web_search_requests ?? 0) + (u?.server_tool_use?.web_fetch_requests ?? 0),
  }
}

export const dayOf = (ms: number, timeZone: string): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
  } catch {
    return new Date(ms).toISOString().slice(0, 10) // bad timezone string: fall back to UTC
  }
}

/** Who paid: the ChatGPT or Claude plan, Claude Code, local, or an API key of the model's provider. */
export const payerOf = (billing: BillingSource, model: string, source: string): string =>
  source === 'claude-code' ? 'claude_code' : source === 'codex' || source === 'cursor' || source === 'grok' ? source : billing === 'subscription' ? (providerOf(model) === 'claude-cli' ? 'claude_plan' : isCliChat(providerOf(model)) ? providerOf(model) : 'chatgpt_plan') : billing === 'local' ? 'local' : `${providerOf(model)}_key`

const usd = (n: number) => `$${n.toFixed(2)}`

/** H1: per-call usage ledger (SQLite) and daily cap checks. Day = settings.timezone. */
export class Usage {
  /** Injectable clock for tests. */
  now: () => number = Date.now
  constructor(private db: DB, private settings: () => Settings) {
    db.exec(`CREATE TABLE IF NOT EXISTS usage(day TEXT NOT NULL, agent_id TEXT NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL,
      input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
      cache_write INTEGER NOT NULL DEFAULT 0, server_tools INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0,
      billing TEXT NOT NULL DEFAULT 'api_key',
      PRIMARY KEY(day, agent_id, source, model, billing))`)
    db.exec(`CREATE TABLE IF NOT EXISTS usage_calls(at INTEGER NOT NULL, day TEXT NOT NULL, agent_id TEXT NOT NULL, session_id TEXT NOT NULL,
      source TEXT NOT NULL, model TEXT NOT NULL, provider TEXT NOT NULL, billing TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
      input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL, usd REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS usage_calls_day ON usage_calls(day)`)
    if (!(db.prepare('PRAGMA table_info(usage_calls)').all() as { name: string }[]).some((c) => c.name === 'tier')) db.exec("ALTER TABLE usage_calls ADD COLUMN tier TEXT NOT NULL DEFAULT ''")
    const cols = db.prepare('PRAGMA table_info(usage)').all() as { name: string }[]
    if (!cols.some((c) => c.name === 'billing')) {
      db.exec(`ALTER TABLE usage RENAME TO usage_old;
        CREATE TABLE usage(day TEXT NOT NULL, agent_id TEXT NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL,
          input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
          cache_write INTEGER NOT NULL DEFAULT 0, server_tools INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0,
          billing TEXT NOT NULL DEFAULT 'api_key',
          PRIMARY KEY(day, agent_id, source, model, billing));
        INSERT INTO usage(day,agent_id,source,model,input,output,cache_read,cache_write,server_tools,usd,billing)
          SELECT day,agent_id,source,model,input,output,cache_read,cache_write,server_tools,usd,
            CASE WHEN model LIKE 'local:%' THEN 'local' ELSE 'api_key' END FROM usage_old;
        DROP TABLE usage_old;`)
    }
  }

  /** Called after every record (budget alerts). A throwing hook never breaks recording. */
  onRecord?: (agentId: string | undefined) => void

  private prunedOn = ''
  /** Drops per-call history older than settings.usageConfig.retentionDays (0 = keep). Runs on the first record of each day; the daily totals table is kept. */
  prune(): void {
    const days = this.settings().usageConfig?.retentionDays ?? 90
    if (days > 0) this.db.prepare('DELETE FROM usage_calls WHERE at<?').run(this.now() - days * 86_400_000)
  }

  today = (): string => dayOf(this.now(), resolveTimezone(this.settings().timezone))

  /** `tier`: the service speed a call ran at ('fast', ...); absent or '' = standard. */
  record(o: { agentId?: string; source?: string; model: string; tokens: Tokens; billing?: BillingSource; sessionId?: string; reason?: PayReason; tier?: string }): number {
    const billing: BillingSource = o.billing ?? (o.model.startsWith('local:') ? 'local' : 'api_key')
    // A local model is free unless the owner (or its own model list) gave it a price: estimateUsd is 0 for an unpriced model.
    const cost = billing === 'subscription' ? 0 : estimateUsd(o.model, o.tokens)
    const t = o.tokens
    const day = this.today()
    if (this.prunedOn !== day) { this.prunedOn = day; try { this.prune() } catch {} }
    this.db
      .prepare(
        `INSERT INTO usage(day,agent_id,source,model,input,output,cache_read,cache_write,server_tools,usd,billing) VALUES(?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(day,agent_id,source,model,billing) DO UPDATE SET input=input+excluded.input, output=output+excluded.output,
         cache_read=cache_read+excluded.cache_read, cache_write=cache_write+excluded.cache_write,
         server_tools=server_tools+excluded.server_tools, usd=usd+excluded.usd`,
      )
      .run(this.today(), o.agentId ?? '', o.source ?? 'user', o.model, t.input, t.output, t.cacheRead, t.cacheWrite, t.serverTools, cost, billing)
    this.db
      .prepare('INSERT INTO usage_calls(at,day,agent_id,session_id,source,model,provider,billing,reason,input,output,cache_read,cache_write,usd,tier) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(this.now(), this.today(), o.agentId ?? '', o.sessionId ?? '', o.source ?? 'user', o.model, providerOf(o.model), billing, billing === 'api_key' ? o.reason ?? '' : '', t.input, t.output, t.cacheRead, t.cacheWrite, cost, (o.tier ?? '').slice(0, 20))
    try {
      this.onRecord?.(o.agentId)
    } catch {}
    return cost
  }

  /** What one ledger source spent on one day (default today, in the owner's time zone): dollars and the number of calls (one `usage_calls` row each, so plan and local calls at $0 count too). */
  spentBySource(source: string, day: string = this.today()): { usd: number; calls: number } {
    const r = this.db.prepare('SELECT COALESCE(SUM(usd), 0) AS usd, COUNT(*) AS calls FROM usage_calls WHERE day=? AND source=?').get(day, source) as { usd: number; calls: number }
    return { usd: r.usd, calls: r.calls }
  }

  /** Spend so far today: total, per Bot, per provider, per feature. */
  spentToday(): UsageResponse['today'] {
    const hardStop = this.settings().budget.hardStop
    const rows = (this.db.prepare('SELECT agent_id, source, model, billing, SUM(usd) AS usd, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cr, SUM(cache_write) AS cw, SUM(server_tools) AS st FROM usage WHERE day=? GROUP BY agent_id, source, model, billing').all(this.today()) as { agent_id: string; source: string; model: string; billing: string; usd: number; input: number; output: number; cr: number; cw: number; st: number }[]).map((r) =>
      hardStop && r.billing === 'api_key' && !isPriced(r.model) ? { ...r, usd: estimateUsd(r.model, { input: r.input, output: r.output, cacheRead: r.cr, cacheWrite: r.cw, serverTools: r.st }, true) } : r) // A10: unpriced paid models count at FALLBACK_PRICE against caps
    const perBot: Record<string, number> = {}
    const perProvider: Record<string, number> = {}
    const perFeature: Partial<Record<BudgetFeature, number>> = {}
    let total = 0
    for (const r of rows) {
      total += r.usd
      if (r.agent_id) perBot[r.agent_id] = (perBot[r.agent_id] ?? 0) + r.usd
      const p = providerOf(r.model)
      perProvider[p] = (perProvider[p] ?? 0) + r.usd
      const f = featureOf(r.source)
      perFeature[f] = (perFeature[f] ?? 0) + r.usd
    }
    return { total, perBot, perProvider, perFeature }
  }

  /** The first reached limit (total, Bot, provider, feature), else undefined. Always undefined when hardStop is off. */
  check(agentId?: string, o: { source?: string; model?: string } = {}): { message: string; scope: 'total' | 'bot' | 'provider' | 'feature'; key: string } | undefined {
    const { budget } = this.settings()
    if (!budget.hardStop) return undefined
    const s = this.spentToday()
    if (budget.dailyUsdTotal > 0 && s.total >= budget.dailyUsdTotal) return { message: refusal(s.total, budget.dailyUsdTotal), scope: 'total', key: 'total' }
    if (agentId && budget.dailyUsdPerBot > 0 && (s.perBot[agentId] ?? 0) >= budget.dailyUsdPerBot) return { message: refusal(s.perBot[agentId], budget.dailyUsdPerBot), scope: 'bot', key: `bot:${agentId}` }
    const provider = o.model ? providerOf(o.model) : undefined
    const pcap = provider && (budget.perProvider as Record<string, number | undefined>)[provider]
    if (provider && pcap && (s.perProvider[provider] ?? 0) >= pcap) return { message: refusal(s.perProvider[provider]!, pcap, `${provider} `), scope: 'provider', key: `provider:${provider}` }
    const feature = o.source ? featureOf(o.source) : undefined
    const fcap = feature && budget.perFeature[feature]
    if (feature && fcap && (s.perFeature[feature] ?? 0) >= fcap) return { message: refusal(s.perFeature[feature]!, fcap, `${feature} `), scope: 'feature', key: `feature:${feature}` }
    return undefined
  }

  /** Newly crossed 50/80/100 % thresholds of every active limit today (highest per limit), each reported once per day. */
  alerts(): { key: string; pct: number; spent: number; cap: number }[] {
    const { budget } = this.settings()
    const s = this.spentToday()
    const limits: [string, number, number][] = [['total', s.total, budget.dailyUsdTotal]]
    for (const [id, v] of Object.entries(s.perBot)) limits.push([`bot:${id}`, v, budget.dailyUsdPerBot])
    for (const [p, cap] of Object.entries(budget.perProvider)) limits.push([`provider:${p}`, s.perProvider[p] ?? 0, cap])
    for (const [f, cap] of Object.entries(budget.perFeature)) limits.push([`feature:${f}`, s.perFeature[f as BudgetFeature] ?? 0, cap])
    const day = this.today()
    const all: Record<string, 1> = JSON.parse(kvGet(this.db, 'budgetAlerts') ?? '{}')
    const seen: Record<string, 1> = Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(`${day}|`)))
    const out: { key: string; pct: number; spent: number; cap: number }[] = []
    for (const [key, spent, cap] of limits) {
      if (!(cap > 0)) continue
      const pct = [...BUDGET_ALERT_PCTS].reverse().find((p) => spent >= (cap * p) / 100)
      if (!pct || seen[`${day}|${key}|${cap}|${pct}`]) continue
      for (const p of BUDGET_ALERT_PCTS) if (p <= pct) seen[`${day}|${key}|${cap}|${p}`] = 1 // lower steps are covered by the higher one
      out.push({ key, pct, spent, cap })
    }
    if (out.length || Object.keys(seen).length !== Object.keys(all).length) kvSet(this.db, 'budgetAlerts', JSON.stringify(seen))
    return out
  }

  report(days = 7): UsageResponse {
    const first = dayOf(this.now() - (Math.max(days, 1) - 1) * 86_400_000, resolveTimezone(this.settings().timezone))
    const rows = this.db.prepare('SELECT * FROM usage WHERE day>=? ORDER BY day DESC, agent_id, source').all(first) as Record<string, any>[]
    return {
      rows: rows.map(
        (r): UsageRow => ({
          day: r.day, agentId: r.agent_id, source: r.source, model: r.model, inputTokens: r.input, outputTokens: r.output,
          cacheReadTokens: r.cache_read, cacheWriteTokens: r.cache_write, usd: r.usd,
          priced: r.billing === 'subscription' ? false : rowPriced(r.model, r.usd, r.input + r.output),
          billing: r.billing === 'subscription' || r.billing === 'local' ? r.billing : 'api_key',
        }),
      ),
      today: this.spentToday(),
      budget: this.settings().budget,
      breakdown: this.breakdown(first),
    }
  }

  /** Per-call ledger since `first` (a day), summed per day, model, payer, Bot, feature and chat. */
  private breakdown(first: string): Record<UsageGroup, UsageBreakdownRow[]> {
    const calls = this.db.prepare(`SELECT day, agent_id, session_id, source, model, billing, reason, COUNT(*) AS n, SUM(input+cache_read+cache_write) AS i, SUM(output) AS o, SUM(usd) AS usd
      FROM usage_calls WHERE day>=? GROUP BY day, agent_id, session_id, source, model, billing, reason`).all(first) as { day: string; agent_id: string; session_id: string; source: string; model: string; billing: BillingSource; reason: string; n: number; i: number; o: number; usd: number }[]
    const out = { day: new Map<string, UsageBreakdownRow>(), model: new Map(), payer: new Map(), bot: new Map(), feature: new Map(), chat: new Map() } as Record<UsageGroup, Map<string, UsageBreakdownRow>>
    const add = (g: UsageGroup, key: string, r: (typeof calls)[number], reason?: PayReason) => {
      const row = out[g].get(key) ?? { key, calls: 0, inputTokens: 0, outputTokens: 0, usd: 0, priced: true, ...(reason ? { reason } : {}) }
      row.calls += r.n; row.inputTokens += r.i; row.outputTokens += r.o; row.usd += r.usd
      if (r.billing !== 'subscription' && !rowPriced(r.model, r.usd, r.i + r.o)) row.priced = false
      out[g].set(key, row)
    }
    for (const r of calls) {
      const payer = payerOf(r.billing, r.model, r.source)
      add('day', r.day, r); add('model', r.model, r); add('payer', r.reason ? `${payer}:${r.reason}` : payer, r, (r.reason || undefined) as PayReason | undefined)
      add('bot', r.agent_id, r); add('feature', featureOf(r.source), r); add('chat', r.session_id, r)
    }
    return Object.fromEntries(Object.entries(out).map(([g, m]) => [g, [...m.values()].sort((a, b) => g === 'day' ? (a.key < b.key ? 1 : -1) : b.usd - a.usd || b.calls - a.calls)])) as Record<UsageGroup, UsageBreakdownRow[]>
  }

  /** Context bar: the session's latest model request (real input size). */
  setLast(sessionId: string, model: string, t: Tokens): void {
    kvSet(this.db, `lastReq:${sessionId}`, JSON.stringify({ model, used: t.input + t.cacheRead + t.cacheWrite, input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite, at: this.now() }))
  }
  last(sessionId: string): { model: string; used: number; input?: number; output?: number; cacheRead: number; cacheWrite?: number; at: number } | undefined {
    const v = kvGet(this.db, `lastReq:${sessionId}`)
    return v ? JSON.parse(v) : undefined
  }

  // ---- budget pause flag: "this Bot hit its cap on <day>"; heartbeat/routine code reads isPaused ----
  private flags(): Record<string, string> {
    return JSON.parse(kvGet(this.db, 'budgetPaused') ?? '{}')
  }
  /** Mark a Bot (or '' for the global cap) as budget-paused for today. `daily` = a daily USD cap did it, so isPaused re-checks the cap (a raised cap or Stop-at-limit off lifts it at once). */
  pause(agentId: string, o: { daily?: boolean } = {}): void {
    const f = this.flags(), today = this.today()
    const [day, kind] = (f[agentId] ?? '').split('|')
    // Flag per key: `<day>` plain, `<day>|daily` a daily cap, `<day>|both` both. One cause never replaces the other (either order).
    const had = day === today ? (kind === 'both' ? 'both' : kind === 'daily' ? 'daily' : 'plain') : undefined
    const now = o.daily ? 'daily' : 'plain'
    const next = had && had !== now ? 'both' : now
    f[agentId] = next === 'plain' ? today : `${today}|${next}`
    kvSet(this.db, 'budgetPaused', JSON.stringify(f))
  }
  /** True while paused for today's cap (clears itself when the day rolls over, or when a daily cap that caused it is no longer reached). */
  isPaused(agentId: string): boolean {
    const f = this.flags()
    const today = this.today()
    let paused = false
    for (const key of agentId ? [agentId, ''] : ['']) {
      const v = f[key]
      if (v === undefined || v.split('|')[0] !== today) continue
      const kind = v.split('|')[1]
      if ((kind === 'daily' || kind === 'both') && !this.check(key || undefined)) { // check() only reads the ledger: it never pauses
        // Lifting the daily cap clears only what that cap caused: a plain pause for today stays.
        if (kind === 'daily') delete f[key]; else f[key] = today
        kvSet(this.db, 'budgetPaused', JSON.stringify(f))
        if (kind === 'daily') continue
      }
      paused = true
    }
    return paused
  }
  clearPauses(): void {
    kvSet(this.db, 'budgetPaused', '{}')
  }
}

const refusal = (spent: number, cap: number, what = '') =>
  `Daily ${what}spend limit reached (${usd(spent)} of ${usd(cap)}). Raise it in ${SETTINGS_PATHS.spending} or wait until tomorrow.`
