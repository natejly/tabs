import { isDateOnly, withZone } from './time.js'

const f = (tz: string, o: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: tz, ...o }).format(d)
const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }
const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }

/** Reads a Google/ISO/RFC 2822 time (local ones in `tz`) into a Date, or undefined. */
function parse(s: string | undefined, tz: string): { d: Date; allDay: boolean } | undefined {
  if (!s) return undefined
  try {
    if (isDateOnly(s)) return { d: new Date(`${s.trim()}T12:00:00Z`), allDay: true }
    const d = new Date(/^\d{4}-\d\d-\d\d/.test(s.trim()) ? withZone(s, tz) : s)
    return Number.isNaN(d.getTime()) ? undefined : { d, allDay: false }
  } catch { return undefined }
}

/** "Wed, Oct 21, 2:00 PM" (or "Wed, Oct 21" for a date). Unparseable input is returned as is. */
export function fmtWhen(s: string | undefined, tz: string): string {
  const p = parse(s, tz)
  if (!p) return s ?? ''
  return p.allDay ? f('UTC', DAY, p.d) : `${f(tz, DAY, p.d)}, ${f(tz, TIME, p.d)}`
}

const SHORT: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
const nodots = (t: string) => t.replace(/\s/g, ' ').replace(':00', '')

/** "Wed Oct 21 · 2–3 PM" (one AM/PM when shared, minutes only when non-zero), "Wed Oct 21 · All day", "Oct 21 – Oct 23" across days. */
export function fmtRange(a: string | undefined, b: string | undefined, tz: string): string {
  const x = parse(a, tz), y = parse(b, tz)
  if (!x || !y) return [fmtWhen(a, tz), fmtWhen(b, tz)].filter(Boolean).join(' \u2013 ')
  const day = (p: { d: Date; allDay: boolean }) => f(p.allDay ? 'UTC' : tz, DAY, p.d).replace(',', '')
  if (x.allDay || y.allDay) return `${day(x)} \u00b7 All day`
  if (f(tz, DAY, x.d) !== f(tz, DAY, y.d)) return `${f(tz, SHORT, x.d)} \u2013 ${f(tz, SHORT, y.d)}`
  const [s, e] = [nodots(f(tz, TIME, x.d)), nodots(f(tz, TIME, y.d))]
  return `${day(x)} \u00b7 ${s.slice(-2) === e.slice(-2) ? s.slice(0, -3) : s}\u2013${e}`
}
