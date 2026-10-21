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

/** "Wed, Oct 21, 2:00 PM – 3:00 PM" on one day, both full times otherwise. */
export function fmtRange(a: string | undefined, b: string | undefined, tz: string): string {
  const x = parse(a, tz), y = parse(b, tz)
  if (!x || !y) return [fmtWhen(a, tz), fmtWhen(b, tz)].filter(Boolean).join(' – ')
  if (x.allDay || y.allDay) return fmtWhen(a, tz)
  return f(tz, DAY, x.d) === f(tz, DAY, y.d) ? `${fmtWhen(a, tz)} – ${f(tz, TIME, y.d)}` : `${fmtWhen(a, tz)} – ${fmtWhen(b, tz)}`
}
