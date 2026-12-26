// Time windows in the owner's zone. Its own file, free of imports, so anything may use it.

/** Minutes since local midnight in an IANA zone (falls back to the server's zone for an unknown name). */
export function localMinutes(now: Date, tz: string): number {
  try {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0)
    return n('hour') * 60 + n('minute')
  } catch {
    return now.getHours() * 60 + now.getMinutes()
  }
}
export const toMinutes = (hm: string): number => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))

/** Is `now` inside [start, end) in `tz`? Handles overnight windows (22:00–06:00). null = always. */
export function inActiveHours(now: Date, tz: string, win: { start: string; end: string } | null): boolean {
  if (!win) return true
  const m = localMinutes(now, tz)
  const s = toMinutes(win.start)
  const e = toMinutes(win.end)
  if (s === e) return true
  return s < e ? m >= s && m < e : m >= s || m < e
}
