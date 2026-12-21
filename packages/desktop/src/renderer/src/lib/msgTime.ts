import { clock, dayText } from './timeFormat'

/** Per-message time: "3:04 PM" today, "Oct 26, 3:04 PM" for earlier days. */
export function msgTime(at: number, now = Date.now()): string {
  const d = new Date(at)
  const t = clock(d)
  return d.toDateString() === new Date(now).toDateString() ? t : `${dayText(d, { month: 'short', day: 'numeric' })}, ${t}`
}
