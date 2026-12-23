import type { Entry } from '@boathouse/protocol'

/** Stable partition: items still waiting in the queue go last, in their send order. */
export function queuedLast<T>(items: T[], isQueued: (t: T) => boolean): T[] {
  const q = items.filter(isQueued)
  return q.length ? [...items.filter((t) => !isQueued(t)), ...q] : items
}

/** Waiting for the model: held behind the turn (`queued`) or typed into it and not read yet (`steering`). Both stay pinned below live output, like Claude Code's queue. */
export const isQueuedEntry = (e: Entry): boolean => e.body.kind === 'user_message' && (e.body.queued === true || e.body.steering === true) && !e.body.unsent

/** The owner message a steer acknowledgement (steerack) belongs to. The ack is posted before the model reads that message, so it is not an answer to it. */
export const ackOf = (e: Entry): string | undefined => (e.body.kind === 'assistant_text' && e.body.ack === true ? e.body.replyTo : undefined)

/** Each acknowledgement right under the message it acknowledges, wherever that sits (pinned at the foot while it waits, or where the turn took it up): above it, it reads as the Bot's answer to a message still Queued. */
export function acksUnder(entries: Entry[]): Entry[] {
  const ids = new Set(entries.map((e) => e.entryId))
  const acks = new Map<string, Entry[]>()
  for (const e of entries) { const p = ackOf(e); if (p && ids.has(p)) acks.set(p, [...(acks.get(p) ?? []), e]) }
  if (!acks.size) return entries
  return entries.flatMap((e) => (ackOf(e) && ids.has(ackOf(e)!) ? [] : [e, ...(acks.get(e.entryId) ?? [])]))
}

/** Chat order: a held message sits after everything live; once a turn takes it up the server records `deliveredSeq` and it lands right after that entry, not back at its send position. Old entries without it stay at their seq. */
export function chatOrder(entries: Entry[]): Entry[] {
  const at = (e: Entry): number => (e.body.kind === 'user_message' && e.body.deliveredSeq !== undefined ? Math.max(e.seq, e.body.deliveredSeq + 0.5) : e.seq)
  const moved = entries.some((e) => at(e) !== e.seq)
  return acksUnder(queuedLast(moved ? entries.map((e, i) => ({ e, i })).sort((a, b) => at(a.e) - at(b.e) || a.i - b.i).map((x) => x.e) : entries, isQueuedEntry))
}
