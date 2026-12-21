import { clock, dayText } from './timeFormat'
import { BUDGET_FEATURES, PROVIDER_IDS } from '@boathouse/protocol'
import type { Agent, Budget, BudgetFeature, Proactivity, ProviderId, UsageResponse, UsageRow } from '@boathouse/protocol'
import { t } from '../../../shared/i18n'

/** m:ss for a remaining duration (whole hours past 1 h, e.g. "11 h"); "expired" at <= 0. */
export function formatCountdown(msRemaining: number): string {
  if (!(msRemaining > 0)) return t('expired')
  if (msRemaining >= 3_600_000) return t('{n} h', { n: Math.floor(msRemaining / 3_600_000) })
  const total = Math.ceil(msRemaining / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

const DAY = 86_400_000
const startOfDay = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime()

/** "just now" / "5m ago" / "2h ago" / "Yesterday" / locale date. */
export function formatRelative(ts: number, now: number): string {
  const diff = now - ts
  if (diff < 45_000) return t('just now') // also covers small clock skew (negative diff)
  if (diff < 3_600_000) return t('{n}m ago', { n: Math.max(1, Math.round(diff / 60_000)) })
  if (diff < DAY && startOfDay(ts) === startOfDay(now)) return t('{n}h ago', { n: Math.floor(diff / 3_600_000) })
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY)
  if (days === 1) return t('Yesterday')
  return dayText(ts, { month: 'short', day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) })
}

/** Compact age for tight spots: now, 5m, 3h, Tue (within a week), else a short date. */
export function formatShort(ts: number, now: number): string {
  const diff = now - ts
  if (diff < 45_000) return t('now')
  if (diff < 3_600_000) return t('{n}m', { n: Math.max(1, Math.round(diff / 60_000)) })
  if (diff < DAY && startOfDay(ts) === startOfDay(now)) return t('{n}h', { n: Math.floor(diff / 3_600_000) })
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY)
  return dayText(ts, days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' })
}

/** A list row's day, the way Messages writes it: the time today, "Yesterday", the weekday this week, a short date before that (the year past ten months). */
export function formatDay(ts: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY)
  if (days <= 0) return clock(ts)
  if (days === 1) return t('Yesterday')
  return dayText(ts, days < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) })
}

export const isValidHHMM = (s: unknown): s is string =>
  typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

/** '08:30' -> '8:30 AM'; invalid input is returned unchanged. */
export function formatTime12(hhmm: string): string {
  if (!isValidHHMM(hhmm)) return hhmm
  const [h, m] = hhmm.split(':').map(Number)
  // The pick, the system switch, then the region's own default (en-GB is 24-hour): the same answer as every other clock.
  return clock(new Date(2000, 0, 1, h, m)).replace(/\s/g, ' ')
}

/** "9:00 AM – 9:00 PM", or "All day" when there are no active hours. */
export function formatActiveHours(ah: Proactivity['activeHours'] | undefined): string {
  return ah ? `${formatTime12(ah.start)} – ${formatTime12(ah.end)}` : t('All day')
}

/** "$0.42", "$12.30", "<$0.01" for tiny positives. */
export function formatUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '$0.00'
  if (n < 0.005) return '<$0.01'
  return `$${n.toFixed(2)}`
}

export interface BudgetBar { pct: number; level: 'ok' | 'warn' | 'bad'; label: string }
/** Progress info for spend vs cap. warn >= 75 %, bad >= 100 %. A cap <= 0 means "no cap". */
export function budgetBar(spent: number, cap: number): BudgetBar {
  const s = Number.isFinite(spent) && spent > 0 ? spent : 0
  if (!(cap > 0)) return { pct: 0, level: 'ok', label: `${formatUsd(s)} (no cap)` }
  const ratio = s / cap
  return {
    pct: Math.min(100, Math.max(0, Math.round(ratio * 100))),
    level: ratio >= 1 ? 'bad' : ratio >= 0.75 ? 'warn' : 'ok',
    label: `${formatUsd(s)} of ${formatUsd(cap)}`,
  }
}

export const PROVIDER_LABELS: Record<ProviderId, string> = { anthropic: 'Anthropic', openai: 'OpenAI', fireworks: 'Fireworks', local: 'Local', 'claude-cli': 'Claude plan' }
export const FEATURE_LABELS: Record<BudgetFeature, string> = {
  chat: 'Chat', routines: 'Routines', tasks: 'Background tasks', heartbeat: 'Heartbeat', agents: 'Bot-to-Bot', 'claude-code': 'Claude Code', background: 'Reviewer & misc',
}
/** Budget-view rows: every provider and feature with a limit or spend today. */
export function budgetRows(today: UsageResponse['today'], budget: Budget): { kind: 'provider' | 'feature'; id: string; name: string; spent: number; cap: number }[] {
  const out: ReturnType<typeof budgetRows> = []
  for (const id of PROVIDER_IDS) {
    if (id === 'claude-cli') continue // a plan has no per-provider dollar cap
    const spent = today.perProvider?.[id] ?? 0, cap = budget.perProvider?.[id] ?? 0
    if (cap > 0 || spent > 0) out.push({ kind: 'provider', id, name: PROVIDER_LABELS[id], spent, cap })
  }
  for (const id of BUDGET_FEATURES) {
    const spent = today.perFeature?.[id] ?? 0, cap = budget.perFeature?.[id] ?? 0
    if (cap > 0 || spent > 0) out.push({ kind: 'feature', id, name: FEATURE_LABELS[id], spent, cap })
  }
  return out
}

/** 842 -> "842", 12345 -> "12.3k", 1_200_000 -> "1.2M". */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0'
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** `priced`/`unpriced` count rows by whether the server knew the model's price. */
export interface UsageTotals { usd: number; inputTokens: number; outputTokens: number; cacheTokens: number; priced: number; unpriced: number }
export interface UsageSummary {
  totalUsd: number
  byDay: (UsageTotals & { day: string })[]
  byBot: (UsageTotals & { agentId: string; name: string })[]
  bySource: (UsageTotals & { source: string })[]
}
const zero = (): UsageTotals => ({ usd: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, priced: 0, unpriced: 0 })
const add = (t: UsageTotals, r: UsageRow) => {
  t.usd += r.usd ?? 0
  t.inputTokens += r.inputTokens ?? 0
  t.outputTokens += r.outputTokens ?? 0
  t.cacheTokens += (r.cacheReadTokens ?? 0) + (r.cacheWriteTokens ?? 0)
  if (r.priced === false) t.unpriced++
  else t.priced++
}
/** Cost text: "—" when nothing in the group has a known price. */
export const spendLabel = (t: Pick<UsageTotals, 'usd' | 'priced' | 'unpriced'>): string => (t.unpriced > 0 && t.priced === 0 ? '—' : formatUsd(t.usd))
/** Aggregates rows per day (ascending), per bot (spend desc) and per source (spend desc). */
export function summarizeUsage(rows: UsageRow[], agents: Pick<Agent, 'id' | 'name'>[] = []): UsageSummary {
  const days = new Map<string, UsageTotals>()
  const bots = new Map<string, UsageTotals>()
  const sources = new Map<string, UsageTotals>()
  let totalUsd = 0
  for (const r of rows) {
    for (const [m, k] of [[days, r.day], [bots, r.agentId], [sources, r.source]] as const) {
      let t = m.get(k)
      if (!t) m.set(k, (t = zero()))
      add(t, r)
    }
    totalUsd += r.usd ?? 0
  }
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id
  const byUsd = <T extends { usd: number }>(a: T, b: T) => b.usd - a.usd
  return {
    totalUsd,
    byDay: [...days].map(([day, t]) => ({ day, ...t })).sort((a, b) => a.day.localeCompare(b.day)),
    byBot: [...bots].map(([agentId, t]) => ({ agentId, name: name(agentId), ...t })).sort(byUsd),
    bySource: [...sources].map(([source, t]) => ({ source, ...t })).sort(byUsd),
  }
}

/** 120 -> "Every 2 hours". */
export function intervalLabel(minutes: number): string {
  const m = Math.round(minutes)
  if (m <= 1) return 'Every minute'
  if (m < 60) return `Every ${m} minutes`
  if (m % 1440 === 0) return m === 1440 ? 'Every day' : `Every ${m / 1440} days`
  if (m % 60 === 0) return m === 60 ? 'Every hour' : `Every ${m / 60} hours`
  return `Every ${m} minutes`
}
