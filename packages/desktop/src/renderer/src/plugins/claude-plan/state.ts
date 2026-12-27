import type { ClaudeModelList, ClaudePlanStatus, PlanWindow } from '@boathouse/protocol'
import type { BarWindow } from '../../components/PlanBars'
import type { Badge } from '../../lib/providerStates'
import { dateClock } from '../../lib/timeFormat'
import { localeTag, t } from '../../../../shared/i18n'

export interface ClaudeState {
  badge: Badge
  /** Plain steps still to do, in order. */
  steps: ('install' | 'signin')[]
  /** The button that finishes the job: turn the plan on, turn it off, or none. */
  action: 'enable' | 'disable' | null
  /** Switched on while the CLI is no longer signed in: still offer to turn it off. */
  canTurnOff: boolean
  /** "Max plan" while connected. */
  planLine: string | null
  /** Routines and the like cannot use this plan: shown when connected or signed in. */
  showLimits: boolean
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)

export function claudeState(st: ClaudePlanStatus): ClaudeState {
  const signedIn = st.state === 'signed_in'
  const connected = signedIn && st.enabled
  const badge: Badge = connected ? { text: 'Connected', cls: 'ok' } : st.state === 'expired' ? { text: 'Sign-in expired', cls: 'bad' } : { text: 'Not connected', cls: '' }
  return {
    badge,
    steps: signedIn ? [] : st.state === 'not_installed' ? ['install', 'signin'] : ['signin'],
    action: connected ? 'disable' : signedIn ? 'enable' : null,
    canTurnOff: st.enabled && !signedIn,
    planLine: connected && st.plan ? `${cap(st.plan)} plan` : null,
    showLimits: signedIn,
  }
}

const WINDOW_NAMES: Record<string, string> = { seven_day_oauth_apps: 'Weekly (apps)', extra_usage: 'Extra usage', five_hour: '5-hour', seven_day: 'Weekly', seven_day_opus: 'Weekly Opus', seven_day_sonnet: 'Weekly Sonnet', seven_day_overage_included: 'Weekly (extra usage included)', overage: 'Extra usage' }
/** One line per window the plan reported, e.g. "5-hour: 37% used, resets Mon 3:00 PM". Without a number it says the status, never a made-up percent. */
export function windowLines(st: ClaudePlanStatus, fmt: (ms: number) => string = (ms) => new Date(ms).toLocaleString(localeTag(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })): string[] {
  return (st.windows ?? []).map((w) => {
    const use = w.percent !== undefined ? `${+w.percent.toFixed(1)}% used` : w.status === 'rejected' ? 'limit reached' : w.status === 'allowed_warning' ? 'near limit' : 'within limit'
    const name = w.label ?? WINDOW_NAMES[w.kind] ?? (w.kind[0]!.toUpperCase() + w.kind.slice(1).replace(/_/g, ' '))
    return `${name}: ${use}${w.resetsAt ? `, resets ${fmt(w.resetsAt)}` : ''}`
  })
}

/** One sentence for the Model list row: where the models come from and how fresh that is. */
export function modelListLine(l: ClaudeModelList): string {
  if (!l.listed) return t('Claude Code did not answer, so this is the built-in list.')
  const when = l.at ? dateClock(l.at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
  if (l.failed) return when ? t('Claude Code did not answer, so this is its list from {when}.', { when }) : t('Claude Code did not answer, so this is its last list.')
  return l.builtIn ? t('{listed} from Claude Code and {builtIn} built in, updated {when}.', { listed: l.listed, builtIn: l.builtIn, when }) : t('{listed} from Claude Code, updated {when}.', { listed: l.listed, when })
}

export const CLAUDE_LOGIN = 'claude auth login'
export const CLAUDE_INSTALL_URL = 'https://claude.com/claude-code'
export const CLAUDE_LIMITS = "Chats and background work count against your plan's limits."

/** The plan's windows in the shared bar shape: a real label for each, and only those with a number. */
export const claudePlanWindows = (st: ClaudePlanStatus | null | undefined): PlanWindow[] => (st?.state === 'signed_in' ? st.windows ?? [] : []).filter((w) => w.percent !== undefined).map((w) => ({ kind: w.kind, label: w.label ?? WINDOW_NAMES[w.kind] ?? (w.kind[0]!.toUpperCase() + w.kind.slice(1).replace(/_/g, ' ')), percent: w.percent!, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) }))

const USAGE_NAMES: Record<string, string> = { five_hour: 'Current session', seven_day: 'Weekly (all models)', seven_day_opus: 'Weekly (Opus)', seven_day_sonnet: 'Weekly (Sonnet)' }
const usageRank = (k: string): number => (k === 'five_hour' ? 0 : k === 'seven_day' ? 1 : 2)
/** The windows Claude's own /usage lists, in its order: session, weekly, then per model. Other windows (extra usage, apps) are left out here.
 *  With no plan numbers, a session's own rate-limit notice stands in as one bar with just its status words. */
export function claudeUsageBars(st: ClaudePlanStatus | null | undefined, rate?: { status: string; kind?: string; resetsAt?: number; utilization?: number }): BarWindow[] {
  const planned = (st?.state === 'signed_in' ? st.windows ?? [] : []).filter((w) => w.percent !== undefined && (w.kind in USAGE_NAMES || w.kind.startsWith('model_scoped_')))
  if (planned.length) return planned.map((w) => ({ kind: w.kind, label: USAGE_NAMES[w.kind] ?? w.label ?? 'Weekly (model)', percent: w.percent!, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) })).sort((a, b) => usageRank(a.kind) - usageRank(b.kind))
  if (!rate || rate.status === 'allowed') return []
  const kind = rate.kind ?? 'seven_day'
  return [{ kind, label: USAGE_NAMES[kind] ?? WINDOW_NAMES[kind] ?? 'Usage limit', ...(rate.utilization !== undefined ? { percent: rate.utilization * 100 } : { note: rate.status === 'rejected' ? 'Limit reached' : 'Near limit' }), ...(rate.resetsAt ? { resetsAt: rate.resetsAt } : {}) }]
}
