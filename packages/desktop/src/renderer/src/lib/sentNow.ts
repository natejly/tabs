import type { Entry } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'
import { isQueuedEntry } from './queueOrder'

/**
 * Send now pressed on a waiting message: its bubble leaves the waiting list at once, before the server's update arrives, and sits after the entry that was newest then.
 * Keyed by message id, value = that entry's seq. The mark only changes how the one stored entry is read, so the message is never on screen twice or not at all;
 * a failed request drops the mark and the bubble is back in the waiting list with Send now. The server's own update (no longer waiting, with its `deliveredSeq`) replaces it.
 */
let marks: ReadonlyMap<string, number> = new Map()
const subs = new Set<() => void>()
const set = (next: Map<string, number>) => { marks = next; subs.forEach((f) => f()) }

/** The press takes the row out from under the pointer and the next waiting row slides into its place: the second click of a double press must not act on that one. */
const DOUBLE_PRESS_MS = 500
let pressedAt = -Infinity
export const sentNowJustPressed = (now = performance.now()): boolean => now - pressedAt < DOUBLE_PRESS_MS

/** False when it is already marked: a second press sends nothing. */
export function markSentNow(id: string, afterSeq: number, now = performance.now()): boolean {
  if (marks.has(id)) return false
  pressedAt = now
  set(new Map(marks).set(id, afterSeq))
  return true
}
export function unmarkSentNow(id: string): void {
  if (!marks.has(id)) return
  const next = new Map(marks)
  next.delete(id)
  set(next)
}
export function useSentNow(): ReadonlyMap<string, number> { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => marks, () => marks) }

/** The seq a message sent now sits after: the newest entry the server has stored (local, not yet stored sends carry made-up seqs). */
export const newestSeq = (entries: Entry[], local: (id: string) => boolean = () => false): number => entries.reduce((m, e) => (local(e.entryId) ? m : Math.max(m, e.seq)), 0)

/** The entries as the owner should see them: a marked message that the server still reports waiting reads as sent, placed where it was sent from. Same array when nothing is marked. */
export function withSentNow(entries: Entry[], sent: ReadonlyMap<string, number> = marks): Entry[] {
  if (!sent.size || !entries.some((e) => sent.has(e.entryId) && isQueuedEntry(e))) return entries
  return entries.map((e) => (sent.has(e.entryId) && isQueuedEntry(e) ? { ...e, body: { ...e.body, queued: false, steering: false, deliveredSeq: sent.get(e.entryId)! } } as Entry : e))
}

/** The server caught up (the stored entry no longer waits): its own flags and position take over. */
export function reconcileSentNow(entries: Entry[]): void {
  if (!marks.size) return
  const done = entries.filter((e) => marks.has(e.entryId) && !isQueuedEntry(e))
  if (!done.length) return
  const next = new Map(marks)
  for (const e of done) next.delete(e.entryId)
  set(next)
}
