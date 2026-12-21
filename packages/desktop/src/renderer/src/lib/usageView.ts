import { resolveTimezone } from '@boathouse/protocol'
import { dayText } from './timeFormat'
import type { UsageFeature, UsageRange, UsageRangeResponse } from '@boathouse/protocol'

export const RANGE_OPTIONS: { value: UsageRange; label: string }[] = [
  { value: 'today', label: 'Today' }, { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }, { value: 'month', label: 'This month' }, { value: '90d', label: '90 days' },
]
export type UsageMetric = 'cost' | 'tokens' | 'limits'
export const METRIC_OPTIONS: { value: UsageMetric; label: string }[] = [{ value: 'cost', label: 'Cost' }, { value: 'tokens', label: 'Tokens' }, { value: 'limits', label: 'Limits' }]
/** Mod+Shift+1..4 pick Today, 7 days, 30 days, 90 days; 5 is this month. */
export const rangeFromKey = (code: string): UsageRange | undefined => ({ Digit1: 'today', Digit2: '7d', Digit3: '30d', Digit4: '90d', Digit5: 'month' } as Record<string, UsageRange>)[code]
/** Days of ledger the legacy Details table needs for a period. */
export const RANGE_DAYS: Record<UsageRange, number> = { today: 1, '7d': 7, '30d': 30, month: 31, '90d': 90 }
/** Days of ledger the Details table asks for: a fixed count, except This month = the days since the 1st in the owner's timezone, so it matches the headline. */
export function daysFor(range: UsageRange, now: number, tz?: string): number {
  if (range !== 'month') return RANGE_DAYS[range]
  try {
    const d = dayText(now, { timeZone: resolveTimezone(tz), day: 'numeric', numberingSystem: 'latn' })
    const n = Number(/\d+/.exec(d)?.[0]) // ja, ko and zh-Hans add a unit suffix ("5日"), so take the digits
    return n >= 1 && n <= 31 ? n : RANGE_DAYS.month
  } catch { return RANGE_DAYS.month }
}
export const RANGE_HEAD: Record<UsageRange, { head: string; prev: string }> = {
  today: { head: 'Spent today so far', prev: 'yesterday' },
  '7d': { head: 'Spent in the last 7 days', prev: 'the previous 7 days' },
  '30d': { head: 'Spent in the last 30 days', prev: 'the previous 30 days' },
  month: { head: 'Spent this month so far', prev: 'the same days last month' },
  '90d': { head: 'Spent in the last 90 days', prev: 'the previous 90 days' },
}
export const FEATURE_NAMES: Record<UsageFeature, string> = {
  chat: 'Chat replies', voice: 'Voice', routines: 'Routines and check-ins', workers: 'Workers and Bot-to-Bot', code: 'Claude Code',
  memory: 'Memory and summaries', titles: 'Chat titles', checks: 'Approval checks', other: 'Other background',
}
export const ROUTE_NAMES: Record<string, string> = {
  claude_plan: 'Claude plan', chatgpt_plan: 'ChatGPT plan', claude_code: 'Claude Code', codex: 'Codex', cursor: 'Cursor', grok: 'Grok', local: 'Local models',
  opencode_key: 'OpenCode', // historical ledger rows
  anthropic_key: 'Anthropic key', openai_key: 'OpenAI key', fireworks_key: 'Fireworks key',
}
export const routeName = (r: string): string => ROUTE_NAMES[r] ?? r.replace(/_key$/, ' key')

/** "Up 12% vs yesterday ($3.20)", or null when there is nothing to compare against. */
export function deltaText(total: number, prev: number, prevLabel: string, fmt: (n: number) => string): { text: string; up: boolean } | null {
  if (!(prev > 0)) return null
  const d = Math.round(((total - prev) / prev) * 100)
  return { up: d >= 0, text: `${d >= 0 ? 'Up' : 'Down'} ${Math.abs(d)}% vs ${prevLabel} (${fmt(prev)})` }
}

/** A round chart ceiling above `max` (two gridlines at top/2 and top). */
export function niceTop(max: number): number {
  if (!(max > 0)) return 1
  const e = 10 ** Math.floor(Math.log10(max)), f = max / e
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e
}

/** Share of `part` in `whole` as "45%" ("<1%" when tiny, "" when whole is 0). */
export const share = (part: number, whole: number): string => (whole > 0 ? (part / whole >= 0.01 || part === 0 ? `${Math.round((part / whole) * 100)}%` : '<1%') : '')

/** Chart axis label for a bucket key: the hour ("14:00"), else "Nov 12". `full` adds the date to an hour ("Nov 12 14:00"), for tooltips and the table. */
export function bucketLabel(key: string, full = false): string {
  const [, m, d] = key.slice(0, 10).split('-')
  const day = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${Number(d)}`
  if (key.includes('T')) return `${full ? `${day} ` : ''}${Number(key.slice(11, 13))}:00`
  return day
}

/** One sentence the chart's aria-label carries. */
export function chartSummary(r: Pick<UsageRangeResponse, 'buckets' | 'total' | 'bots'>, botName: (id: string) => string, fmt: (n: number) => string): string {
  const first = r.buckets[0], last = r.buckets.at(-1)
  const top = r.buckets.reduce((a, b) => (b.usd > a.usd ? b : a), r.buckets[0] ?? { key: '', usd: 0, byBot: {}, tokens: 0, tokensByBot: {} })
  const big = r.bots[0]
  return `Spend by Bot, ${first ? bucketLabel(first.key) : ''} to ${last ? bucketLabel(last.key) : ''}. Total ${fmt(r.total)}.${big ? ` Biggest spender ${botName(big.id)} at ${fmt(big.usd)}.` : ''} Highest ${top.key.includes('T') ? 'hour' : 'day'} ${fmt(top.usd)}.`
}
