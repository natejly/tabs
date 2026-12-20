/** Snooze presets (T3's thread snooze menu). Stored as the claude-code plugin setting `snoozePresets`: JSON array of specs, '' = the defaults.
 *  Spec: `in:<minutes>` or `at:<today|tomorrow|0-6 (Sunday=0)>:<HH:MM>`. */
export const SNOOZE_FOREVER = 8_640_000_000_000_000
export const MAX_SNOOZE_PRESETS = 8
export const DEFAULT_SNOOZE_PRESETS = ['in:60', 'in:180', 'at:today:18:00', 'at:tomorrow:09:00', 'at:1:09:00']
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

const SPEC = /^(?:in:([1-9]\d{0,5})|at:(today|tomorrow|[0-6]):([01]\d|2[0-3]):([0-5]\d))$/
export const validSnoozeSpec = (s: unknown): s is string => typeof s === 'string' && SPEC.test(s)

/** The stored value as a list: unset or bad = the defaults; a valid list (even empty) is kept, at most 8, no duplicates. */
export function parseSnoozePresets(raw: unknown): string[] {
  let v: unknown = raw
  if (typeof raw === 'string') { if (!raw.trim()) return DEFAULT_SNOOZE_PRESETS; try { v = JSON.parse(raw) } catch { return DEFAULT_SNOOZE_PRESETS } }
  if (!Array.isArray(v)) return DEFAULT_SNOOZE_PRESETS
  return [...new Set(v.filter(validSnoozeSpec))].slice(0, MAX_SNOOZE_PRESETS)
}

export function snoozeLabel(spec: string): string {
  const m = SPEC.exec(spec)
  if (!m) return spec
  if (m[1]) { const n = Number(m[1]); return n % 1440 === 0 ? `${n / 1440} ${n === 1440 ? 'day' : 'days'}` : n % 60 === 0 ? `${n / 60} ${n === 60 ? 'hour' : 'hours'}` : `${n} minutes` }
  const day = m[2] === 'today' ? 'Today' : m[2] === 'tomorrow' ? 'Tomorrow' : WEEKDAYS[Number(m[2])]
  return `${day} ${m[3]}:${m[4]}`
}

/** When the spec ends, in the local time of `now`'s clock. `at` specs that are already past roll to the next week for a weekday, and are undefined for Today (the menu hides them). */
export function snoozeAt(spec: string, now: number): number | undefined {
  const m = SPEC.exec(spec)
  if (!m) return undefined
  if (m[1]) return now + Number(m[1]) * 60_000
  const d = new Date(now)
  d.setHours(Number(m[3]), Number(m[4]), 0, 0)
  if (m[2] === 'tomorrow') d.setDate(d.getDate() + 1)
  else if (m[2] !== 'today') { d.setDate(d.getDate() + ((Number(m[2]) - d.getDay() + 7) % 7)); if (d.getTime() <= now) d.setDate(d.getDate() + 7) }
  return d.getTime() > now ? d.getTime() : undefined
}

export const isSnoozed = (s: { snoozedUntil?: number }, now: number): boolean => !!s.snoozedUntil && s.snoozedUntil > now
