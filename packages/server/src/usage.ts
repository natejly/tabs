import { resolveTimezone } from '@grokbot/protocol'
import type { Settings, UsageResponse, UsageRow } from '@grokbot/protocol'
import type { BetaMessage } from './claude.js'
import { kvGet, kvSet, type DB } from './db.js'

import { priceOf } from './providers/models.js'

const WEB_REQUEST_USD = 0.01 // server tool uses (web search/fetch), per request

export interface Tokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  serverTools: number
}

/** Unknown models cost $0 (tokens are still recorded); `isPriced` tells the UI to show "—". */
export function estimateUsd(model: string, t: Tokens): number {
  const p = priceOf(model)
  return p ? ((t.input + t.cacheRead * p.cr + t.cacheWrite * p.cw) * p.in + t.output * p.out) / 1e6 + t.serverTools * WEB_REQUEST_USD : 0
}
export const isPriced = (model: string): boolean => !!priceOf(model)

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

const usd = (n: number) => `$${n.toFixed(2)}`

/** H1: per-call usage ledger (SQLite) and daily cap checks. Day = settings.timezone. */
export class Usage {
  /** Injectable clock for tests. */
  now: () => number = Date.now
  constructor(private db: DB, private settings: () => Settings) {
    db.exec(`CREATE TABLE IF NOT EXISTS usage(day TEXT NOT NULL, agent_id TEXT NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL,
      input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
      cache_write INTEGER NOT NULL DEFAULT 0, server_tools INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0,
      PRIMARY KEY(day, agent_id, source, model))`)
  }

  today = (): string => dayOf(this.now(), resolveTimezone(this.settings().timezone))

  record(o: { agentId?: string; source?: string; model: string; tokens: Tokens }): number {
    const cost = estimateUsd(o.model, o.tokens)
    const t = o.tokens
    this.db
      .prepare(
        `INSERT INTO usage(day,agent_id,source,model,input,output,cache_read,cache_write,server_tools,usd) VALUES(?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(day,agent_id,source,model) DO UPDATE SET input=input+excluded.input, output=output+excluded.output,
         cache_read=cache_read+excluded.cache_read, cache_write=cache_write+excluded.cache_write,
         server_tools=server_tools+excluded.server_tools, usd=usd+excluded.usd`,
      )
      .run(this.today(), o.agentId ?? '', o.source ?? 'user', o.model, t.input, t.output, t.cacheRead, t.cacheWrite, t.serverTools, cost)
    return cost
  }

  /** Spend so far today: total and per Bot. */
  spentToday(): { total: number; perBot: Record<string, number> } {
    const rows = this.db.prepare('SELECT agent_id, SUM(usd) AS usd FROM usage WHERE day=? GROUP BY agent_id').all(this.today()) as { agent_id: string; usd: number }[]
    const perBot: Record<string, number> = {}
    let total = 0
    for (const r of rows) {
      total += r.usd
      if (r.agent_id) perBot[r.agent_id] = r.usd
    }
    return { total, perBot }
  }

  /** The refusal if a cap is already reached, else undefined. */
  check(agentId?: string): { message: string; scope: 'total' | 'bot' } | undefined {
    const { budget } = this.settings()
    const { total, perBot } = this.spentToday()
    if (total >= budget.dailyUsdTotal) return { message: refusal(total, budget.dailyUsdTotal), scope: 'total' }
    if (agentId && (perBot[agentId] ?? 0) >= budget.dailyUsdPerBot) return { message: refusal(perBot[agentId], budget.dailyUsdPerBot), scope: 'bot' }
    return undefined
  }

  report(days = 7): UsageResponse {
    const first = dayOf(this.now() - (Math.max(days, 1) - 1) * 86_400_000, resolveTimezone(this.settings().timezone))
    const rows = this.db.prepare('SELECT * FROM usage WHERE day>=? ORDER BY day DESC, agent_id, source').all(first) as Record<string, any>[]
    return {
      rows: rows.map(
        (r): UsageRow => ({
          day: r.day, agentId: r.agent_id, source: r.source, model: r.model, inputTokens: r.input, outputTokens: r.output,
          cacheReadTokens: r.cache_read, cacheWriteTokens: r.cache_write, usd: r.usd, priced: isPriced(r.model),
        }),
      ),
      today: this.spentToday(),
      budget: this.settings().budget,
    }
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
  /** Mark a Bot (or '' for the global cap) as budget-paused for today. */
  pause(agentId: string): void {
    kvSet(this.db, 'budgetPaused', JSON.stringify({ ...this.flags(), [agentId]: this.today() }))
  }
  /** True while paused for today's cap (clears itself when the day rolls over). */
  isPaused(agentId: string): boolean {
    const f = this.flags()
    return f[agentId] === this.today() || f[''] === this.today()
  }
  clearPauses(): void {
    kvSet(this.db, 'budgetPaused', '{}')
  }
}

const refusal = (spent: number, cap: number) =>
  `Daily spend limit reached (${usd(spent)} of ${usd(cap)}). Raise it in Settings → Usage or wait until tomorrow.`
