import type { UpcomingMeeting } from '@boathouse/protocol'

export const WINDOW_MS = 10 * 60_000
export const POLL_MS = 60_000

/** Soonest future event within 10 minutes that has another attendee or a link. Past and solo events are ignored. */
export function pickUpcoming(list: UpcomingMeeting[], now: number, dismissed: ReadonlySet<string> = new Set()): UpcomingMeeting | null {
  return list
    .filter((m) => m.startsAt >= now && m.startsAt - now <= WINDOW_MS && (m.attendees.length > 0 || !!m.link) && !dismissed.has(m.id))
    .sort((a, b) => a.startsAt - b.startsAt)[0] ?? null
}
export const bannerText = (m: UpcomingMeeting, now: number): string =>
  `${m.title} starts in ${Math.max(1, Math.ceil((m.startsAt - now) / 60_000))} min. Take notes?`

/** One poll: nothing when suggestions are off, else the event to offer. The caller runs it every POLL_MS while the app is open. */
export async function pollUpcoming(d: { suggest(): boolean; fetch(): Promise<UpcomingMeeting[]>; now(): number; dismissed?: ReadonlySet<string> }): Promise<UpcomingMeeting | null> {
  if (!d.suggest()) return null
  return pickUpcoming(await d.fetch(), d.now(), d.dismissed)
}
