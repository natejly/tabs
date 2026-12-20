import type { Routine } from '@boathouse/protocol'
import { clock, dayText } from './timeFormat'

/** Plain-words schedules for "Keep this updated". Anything else goes through the custom picker (lib/routines buildCron). */
export const REFRESH_PRESETS = [
  { label: 'Every hour', cron: '0 * * * *' },
  { label: 'Every morning at 8', cron: '0 8 * * *' },
  { label: 'Weekdays at 9', cron: '0 9 * * 1-5' },
] as const

/** A linked refresh run is going: it started after its last result (the scheduler writes lastRunAt first, lastResult last) and is younger than the 30 min run limit. */
export const refreshing = (r: Pick<Routine, 'state' | 'lastRunAt' | 'lastResult'> | undefined, now: number): boolean =>
  !!r && r.state === 'active' && r.lastRunAt != null && r.lastRunAt > (r.lastResult?.at ?? 0) && now - r.lastRunAt < 30 * 60_000

const dayOf = (ts: number, timeZone?: string) => new Date(ts).toLocaleDateString('en-CA', { timeZone })  // nm-time-ok: an ISO day key, not shown
/** "9:00 AM", or "Tue 9:00 AM" when it is not today. */
export function clockText(ts: number, now: number, timeZone?: string): string {
  const t = clock(ts, { hour: 'numeric', minute: '2-digit', timeZone })
  if (dayOf(ts, timeZone) === dayOf(now, timeZone)) return t
  return `${dayText(ts, { weekday: 'short', timeZone })} ${t}`
}

/** The header's status: "Updated 9:00 AM · next 10:00 AM" when a routine keeps it current, else "Updated 9:00 AM". A paused routine says so instead of a next time. */
export function statusLine(o: { updatedAt?: number; linked: boolean; nextRunAt?: number | null; paused?: boolean; now: number; timeZone?: string }): string {
  const upd = o.updatedAt ? `Updated ${clockText(o.updatedAt, o.now, o.timeZone)}` : 'Not updated yet'
  if (!o.linked) return upd
  if (o.paused) return `${upd} · paused`
  return o.nextRunAt ? `${upd} · next ${clockText(o.nextRunAt, o.now, o.timeZone)}` : upd
}
