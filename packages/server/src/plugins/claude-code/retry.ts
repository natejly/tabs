// Provider-error policy for the runner: which errors are transient, the backoff, and when a usage limit resets. Pure; the runner owns the timers.

export const MAX_RETRIES = 5
/** 1s, 2s, 4s ... capped at 30s; `n` counts earlier tries from 0. */
export const backoffMs = (n: number): number => Math.min(30_000, 1000 * 2 ** n)

const LIMIT = /usage limit|rate.?limit|limit reached|hit your limit|too many requests|\b429\b/i
/** Overloaded, 529 and 5xx, dropped connections. A limit is never transient: waiting a few seconds does not lift it. */
const TRANSIENT = /overloaded|(?:error|status|http|code)\D{0,12}(?:529|50[0-4])\b|\b529\b|ECONNRESET|ETIMEDOUT|socket hang up|temporarily unavailable/i
export const isUsageLimit = (m: string): boolean => LIMIT.test(m)
export const isTransient = (m: string): boolean => !LIMIT.test(m) && TRANSIENT.test(m)

/** Epoch ms of the wall-clock time `h:m` in `tz` (local when omitted) that comes next after `now`. */
function nextAt(h: number, m: number, tz: string | undefined, now: number): number {
  if (!tz) { const d = new Date(now); d.setHours(h, m, 0, 0); return d.getTime() > now ? d.getTime() : d.getTime() + 86_400_000 }
  const wall = (t: number): number => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(t).map((x) => [x.type, x.value]))
    return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!)
  }
  const off = wall(now) - Math.floor(now / 1000) * 1000
  const d = new Date(wall(now)); d.setUTCHours(h, m, 0, 0) // today's date in tz at h:m, as if UTC
  const t = d.getTime() - off
  return t > now ? t : t + 86_400_000 // ponytail: the offset is taken at `now`, so a DST change before the reset is an hour off
}

/** When a usage-limit message says the limit lifts: `...|1760000000` (epoch s), an ISO time, or "resets 3pm (America/New_York)". Undefined = no stated time, or none within a week. */
export function resetAt(msg: string, now: number): number | undefined {
  let t: number | undefined
  const epoch = /\|(\d{10})\b/.exec(msg)
  const iso = /resets?(?: at)?\s+(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)?)/i.exec(msg)
  const wall = /resets?(?: at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z_]+)?)\))?/i.exec(msg)
  if (epoch) t = Number(epoch[1]) * 1000
  else if (iso) t = Date.parse(iso[1]!)
  else if (wall && (wall[3] || wall[2])) {
    let h = Number(wall[1])
    const ap = wall[3]?.toLowerCase()
    if (ap === 'pm' && h < 12) h += 12
    if (ap === 'am' && h === 12) h = 0
    if (h > 23) return undefined
    try { t = nextAt(h, Number(wall[2] ?? 0), wall[4], now) } catch { return undefined } // an unknown zone name
  }
  return t !== undefined && Number.isFinite(t) && t > now && t - now <= 7 * 86_400_000 ? t : undefined
}

export const hhmm = (t: number): string => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
