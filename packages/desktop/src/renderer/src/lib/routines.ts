import type { PluginInfo, Routine } from '@boathouse/protocol'
import { formatRelative, formatTime12 } from './format'
import { localeTag } from '../../../shared/i18n'

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Minimal cron -> English. Returns null when the expression is not one of the simple shapes. */
export function humanCron(cron: string): string | null {
  const p = cron.trim().split(/\s+/)
  if (p.length !== 5) return null
  const [m, h, dom, mon, dow] = p
  const step = /^\*\/(\d+)$/.exec(m)
  if (step && h === '*' && dom === '*' && mon === '*' && dow === '*') return `Every ${step[1]} minutes`
  if (!/^\d+$/.test(m) || dom !== '*' || mon !== '*') return null
  if (h === '*' && dow === '*') return m === '0' ? 'Every hour' : `Hourly at :${m.padStart(2, '0')}`
  if (!/^\d+$/.test(h)) return null
  const t = formatTime12(`${h.padStart(2, '0')}:${m.padStart(2, '0')}`)
  if (dow === '*') return `Daily at ${t}`
  if (dow === '1-5') return `Weekdays at ${t}`
  if (/^[0-6]$/.test(dow)) return `${DOW[Number(dow)]}s at ${t}`
  return null
}

const when = (ms: number) => new Date(ms).toLocaleString(localeTag(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const countdown = (ms: number | null | undefined, now: number) =>
  !ms ? '—' : ms > now ? `in ${Math.max(1, Math.round((ms - now) / 60_000))}m` : formatRelative(ms, now)
const nextLabel = (ms: number, now: number) => (ms - now > 3_600_000 ? when(ms) : countdown(ms, now))

/** Plugin event labels keyed "<pluginId>.<event>", from the catalog. */
export const triggerLabels = (plugins: PluginInfo[]): Record<string, string> =>
  Object.fromEntries(plugins.flatMap((p) => (p.triggers ?? []).map((t) => [`${p.id}.${t.event}`, t.label] as const)))

/** The short chip: `Weekdays at 9:00 AM`, `Once · Tue 3:00 PM`, `Webhook`, `New email`, `15 minutes before a calendar event`. */
export function triggerChip(r: Pick<Routine, 'trigger' | 'triggerText'>, labels: Record<string, string> = {}): string {
  const t = r.trigger
  if (t.kind === 'cron') return humanCron(t.cron) ?? 'Custom schedule'
  if (t.kind === 'once') return `Once · ${when(t.at)}`
  if (t.kind === 'webhook') return 'Webhook'
  return r.triggerText ?? labels[`${t.pluginId}.${t.event}`] ?? t.event
}

/** `Once October 21 at 8:00 PM`. */
const onceText = (ms: number): string => { const d = new Date(ms); return `Once ${d.toLocaleString(localeTag(), { month: 'long', day: 'numeric' })} at ${d.toLocaleString(localeTag(), { hour: 'numeric', minute: '2-digit' })}` }

/** The muted line under a routine name: `Paused`, `Every 10 minutes`, `Once October 21 at 8:00 PM`. */
export function routineSubtitle(r: Routine, labels: Record<string, string> = {}): string {
  if (r.needs) return r.needs
  if (r.state === 'done') return 'Done'
  if (r.state === 'paused') return 'Paused'
  const t = r.trigger
  if (t.kind === 'once') return onceText(t.at)
  return triggerChip(r, labels)
}

/** How often it runs, in plain words ("Every 30 min", "Daily at 8 AM"), ignoring paused or done. */
export function routineFrequency(r: Routine, labels: Record<string, string> = {}): string {
  return routineSubtitle({ ...r, state: 'active', needs: undefined }, labels)
}

export function nextText(r: Routine, now: number): string {
  if (r.state === 'done') return 'Done'
  if (r.needs) return r.needs
  if (r.state === 'paused') return 'Paused'
  if (!r.nextRunAt) return 'On event'
  return nextLabel(r.nextRunAt, now)
}

export function lastText(r: Routine, now: number): string {
  const l = r.lastResult
  if (!l) return r.lastRunAt ? `Ran ${formatRelative(r.lastRunAt, now)}` : 'Never run'
  const what = l.outcome === 'reported' ? `Reported: ${(l.text ?? '').slice(0, 60)}` : l.outcome === 'quiet' ? 'Nothing to report' : l.outcome === 'error' ? `Error${l.text ? `: ${l.text}` : ''}` : l.text ?? 'Skipped'
  return `${formatRelative(l.at, now)} · ${what}`
}

/** `Next Wed 5:00 AM · Last 2h ago · Nothing to report`, or `Runs on event · Never run`. */
export function statusLine(r: Routine, now: number): string {
  const n = nextText(r, now)
  const next = r.state === 'active' && !r.needs && r.nextRunAt ? `Next ${n}` : n === 'On event' ? 'Runs on event' : n
  return `${next} · ${r.lastResult || r.lastRunAt ? `Last ${lastText(r, now)}` : lastText(r, now)}`
}

export const webhookUrl = (base: string, path: string): string => base.replace(/\/+$/, '') + path
/** Hide the secret after `k=` until the owner reveals it. */
export const maskUrl = (url: string): string => url.replace(/(\?k=).+$/, '$1••••••••••••')

// ---- the Add routine form: schedules are picked, never typed ----
export type Frequency = 'hourly' | 'daily' | 'weekdays' | 'weekly'
export const FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: 'hourly', label: 'Every hour' }, { value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Weekdays' }, { value: 'weekly', label: 'Every week' },
]
export const WEEKDAYS = DOW.map((label, i) => ({ value: String(i), label }))

/** Cron for a frequency + HH:MM (+ weekday 0-6). Hourly uses the minutes of `time`. */
export function buildCron(freq: Frequency, time: string, dow = '1'): string {
  const [h, m] = time.split(':').map((x) => String(Number(x) || 0))
  return freq === 'hourly' ? `${m} * * * *` : `${m} ${h} * * ${freq === 'daily' ? '*' : freq === 'weekdays' ? '1-5' : dow}`
}

/** Inverse of buildCron: the picker values for a cron the picker could have made, else null (the edit form then leaves the schedule alone). */
export function parseCron(cron: string): { freq: Frequency; time: string; dow: string } | null {
  const p = cron.trim().split(/\s+/)
  if (p.length !== 5 || !/^\d+$/.test(p[0]!) || p[2] !== '*' || p[3] !== '*') return null
  const [m, h, , , dow] = p as [string, string, string, string, string]
  const two = (x: string) => x.padStart(2, '0')
  if (h === '*') return dow === '*' ? { freq: 'hourly', time: `00:${two(m)}`, dow: '1' } : null
  if (!/^\d+$/.test(h)) return null
  const time = `${two(h)}:${two(m)}`
  if (dow === '*') return { freq: 'daily', time, dow: '1' }
  if (dow === '1-5') return { freq: 'weekdays', time, dow: '1' }
  return /^[0-6]$/.test(dow) ? { freq: 'weekly', time, dow } : null
}

/** Plugin events the owner can pick: only plugins that declare triggers. */
export interface PluginEvent { value: string; label: string; keys: { value: string; label: string }[]; /** The option to start with when one is always needed, and what to call the choice. */ keyDefault?: string; keyLabel?: string; app: string; state?: PluginInfo['state'] }
export function pluginEvents(plugins: PluginInfo[]): PluginEvent[] {
  return plugins.flatMap((p) => (p.triggers ?? []).map((t) => ({ value: `${p.id}|${t.event}`, label: `${t.label} (${p.name})`, keys: t.keyOptions ?? [], app: p.name, state: p.state, ...(t.keyDefault === undefined ? {} : { keyDefault: t.keyDefault, keyLabel: t.keyLabel }) })))
}

/** A datetime-local value ("2026-11-22T09:00") for an epoch-ms time, in the owner's zone. */
export const localInput = (ms: number): string => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

export const PROMPT_MAX = 20_000
/** Why Save is disabled on the Add routine dialog, in plain words, or null when it can go. */
export function routineBlocker(o: { name: string; text: string; reminderMode: boolean; hasBot: boolean; onceAt?: number; now?: number }): string | null {
  if (!o.hasBot) return 'Pick a Bot to save.'
  if (!o.name.trim()) return 'Add a name to save.'
  if (!o.text.trim()) return o.reminderMode ? 'Add the reminder message to save.' : 'Say what the Bot should do to save.'
  if (!o.reminderMode && o.text.trim().length > PROMPT_MAX) return `The instructions are ${(o.text.trim().length - PROMPT_MAX).toLocaleString(localeTag())} characters over the ${PROMPT_MAX.toLocaleString(localeTag())} limit. Shorten them to save.`
  if (o.onceAt !== undefined && !(o.onceAt > (o.now ?? Date.now()))) return 'Pick a time in the future to save.'
  return null
}

/** What the Add routine dialog starts with: a field set, and a schedule only when the suggestion's cron is one the picker can show. */
export interface RoutinePrefill { name: string; prompt: string; schedule?: { freq: Frequency; time: string; dow: string }; /** One set time instead of a schedule. */ at?: number }

/** When a suggested routine runs, in words; null for a cron without a simple shape. */
export const suggestionWhen = (p: { cron: string; at?: number }): string | null => (p.at !== undefined ? onceText(p.at) : humanCron(p.cron))

/** A routine suggestion's name, prompt and cron as dialog fields. A cron the picker cannot express (every 5 minutes) leaves the schedule at its default for the owner to pick. */
export function suggestionPrefill(p: { name: string; prompt: string; cron: string; at?: number }): RoutinePrefill {
  if (p.at !== undefined) return { name: p.name, prompt: p.prompt, at: p.at }
  const schedule = parseCron(p.cron)
  return { name: p.name, prompt: p.prompt, ...(schedule ? { schedule } : {}) }
}
