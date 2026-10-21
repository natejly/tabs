/** Offset of `tz` from UTC at the instant `utcMs`, in minutes. */
function offsetMin(tz: string, utcMs: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]),
  )
  return (Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - Math.floor(utcMs / 1000) * 1000) / 60_000
}

const LOCAL = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?$/
const pad = (n: number) => String(Math.abs(n)).padStart(2, '0')

/** An ISO-ish time as RFC 3339. Times with an offset or Z are kept; local times and dates are read in the owner's `tz`. */
export function withZone(s: string, tz: string): string {
  const t = s.trim()
  if (/T.*(Z|[+-]\d\d:?\d\d)$/i.test(t)) return t
  const m = LOCAL.exec(t)
  if (!m) throw new Error(`"${s}" is not a date or time (use 2026-10-21 or 2026-10-21T14:30)`)
  const [, y, mo, d, h = '00', mi = '00', sec = '00'] = m
  const guess = Date.UTC(+y!, +mo! - 1, +d!, +h, +mi, +sec)
  const off = offsetMin(tz, guess - offsetMin(tz, guess) * 60_000)
  return `${y}-${mo}-${d}T${h}:${mi}:${sec}${off < 0 ? '-' : '+'}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`
}
export const isDateOnly = (s: string): boolean => /^\d{4}-\d\d-\d\d$/.test(s.trim())
