const DAY = 86_400_000
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The time column of a Messages-style Bot row: h:mm AM/PM today, Yesterday, a weekday within 7 days, else M/D/YY. Empty when never active. */
export function railTime(ts: number | undefined, now: number): string {
  if (!ts) return ''
  const d = new Date(ts), n = new Date(now)
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((midnight(n) - midnight(d)) / DAY)
  if (days <= 0) return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
  if (days === 1) return 'Yesterday'
  if (days < 7) return WEEKDAYS[d.getDay()]!
  return `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(-2)}`
}
