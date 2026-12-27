import type { CodeEvent } from '@boathouse/protocol'

// A coding tab that unmounts (closed, or past the Stage's keep-alive) keeps what it had read and where it was scrolled here, so showing it again paints the same transcript in the same place on the first frame (refetching it grew the list and scrolled down in front of the reader).
// Bound: the last MAX sessions, and no more than MAX_EVENTS events across them (a long transcript is the memory cost), whichever bites first; the session just left is always kept.
const MAX = 12
const MAX_EVENTS = 30_000
const events = new Map<string, { events: CodeEvent[]; after: number }>()
/** `seq`/`off`: the row at the top of the view and where it sat. Pixels alone land elsewhere after a remount, since rows off screen are only estimated until drawn (content-visibility). */
export type KeptScroll = { top: number; follow: boolean; seq?: string; off?: number }
const scroll = new Map<string, KeptScroll>()

const total = (): number => { let n = 0; for (const v of events.values()) n += v.events.length; return n }
export const keptEvents = (id: string) => events.get(id)
export function keepEvents(id: string, e: CodeEvent[], after: number): void {
  events.delete(id); events.set(id, { events: e, after })
  while (events.size > 1 && (events.size > MAX || total() > MAX_EVENTS)) events.delete(events.keys().next().value!)
}
export const keptScroll = (id: string) => scroll.get(id)
export function keepScroll(id: string, top: number, follow: boolean, at?: { seq: string; off: number }): void {
  scroll.delete(id); scroll.set(id, { top, follow, ...at })
  while (scroll.size > 50) scroll.delete(scroll.keys().next().value!)
}
/** The session was deleted: nothing of it stays. */
export function forgetKept(id: string): void { events.delete(id); scroll.delete(id) }
