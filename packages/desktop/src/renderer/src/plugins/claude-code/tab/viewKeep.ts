import type { CodeEvent } from '@boathouse/protocol'

// A coding tab unmounts when another tab is in front. What it had read and where it was scrolled is kept here, so showing it again paints the same transcript in the same place on the first frame (refetching it grew the list and scrolled down in front of the reader).
const MAX = 6
const events = new Map<string, { events: CodeEvent[]; after: number }>()
const scroll = new Map<string, { top: number; follow: boolean }>()

export const keptEvents = (id: string) => events.get(id)
export function keepEvents(id: string, e: CodeEvent[], after: number): void {
  events.delete(id); events.set(id, { events: e, after })
  while (events.size > MAX) events.delete(events.keys().next().value!)
}
export const keptScroll = (id: string) => scroll.get(id)
export function keepScroll(id: string, top: number, follow: boolean): void {
  scroll.delete(id); scroll.set(id, { top, follow })
  while (scroll.size > 50) scroll.delete(scroll.keys().next().value!)
}
