import { clock, dayText } from './timeFormat'
import { t } from '../../../shared/i18n'

const DAY = 86_400_000

/** The time column of a Messages-style Bot row: the time today (the system's 12 or 24-hour choice, NM-059), Yesterday, a weekday within 7 days, else a short date. Empty when never active. */
export function railTime(ts: number | undefined, now: number): string {
  if (!ts) return ''
  const d = new Date(ts), n = new Date(now)
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((midnight(n) - midnight(d)) / DAY)
  if (days <= 0) return clock(d)
  if (days === 1) return t('Yesterday')
  if (days < 7) return dayText(d, { weekday: 'long' })
  return dayText(d, { year: '2-digit', month: 'numeric', day: 'numeric' })
}
