import type { Entry } from '@boathouse/protocol'

/** Merge entries by entryId keeping the highest updatedSeq; result ordered by seq. Does not mutate inputs. */
export function mergeEntries(current: Entry[], incoming: Entry[]): Entry[] {
  const byId = new Map<string, Entry>()
  for (const e of current) byId.set(e.entryId, e)
  let changed = false
  for (const e of incoming) {
    const prev = byId.get(e.entryId)
    if (!prev || e.updatedSeq > prev.updatedSeq) {
      byId.set(e.entryId, e)
      changed = true
    }
  }
  if (!changed) return current
  return [...byId.values()].sort((a, b) => a.seq - b.seq || a.createdAt - b.createdAt)
}

export const maxUpdatedSeq = (entries: Entry[]): number => entries.reduce((m, e) => Math.max(m, e.updatedSeq), 0)

/** Upsert by id for small keyed collections (agents, tasks, routines, machines). */
export function upsertById<T>(list: T[], item: T, key: (t: T) => string): T[] {
  const k = key(item)
  const i = list.findIndex((x) => key(x) === k)
  if (i < 0) return [...list, item]
  const next = list.slice()
  next[i] = item
  return next
}

/**
 * Decides which arriving entries flag a Bot unread. A finished reply, report, error or pending approval flags it when it is new,
 * from this session, and the owner is not looking at that chat. `since` is what a reconnect resumes from: without it the stream
 * resent recent entries and chats the owner had read lit up again.
 */
export function unreadWatcher(startedAt: number) {
  let seen = 0
  return {
    since: () => seen,
    flags(e: Entry, viewing: string | null): boolean {
      const replay = e.updatedSeq <= seen
      seen = Math.max(seen, e.updatedSeq)
      const b = e.body
      const notable = (b.kind === 'assistant_text' && !b.streaming && !b.held && !b.ack) || (b.kind === 'routine_report' && !b.held) || b.kind === 'error' || (b.kind === 'approval' && b.status === 'pending')
      return notable && !replay && e.createdAt >= startedAt && viewing !== e.agentId
    },
  }
}

/** Display cut for Start fresh: the newest fresh divider and what follows it. `seq` is the divider's, 0 when there is none. Renderer only; the model-side cut lives on the server. */
export function afterFreshDivider(entries: Entry[]): { entries: Entry[]; seq: number } {
  const i = entries.findLastIndex((e) => e.body.kind === 'notice' && !!(e.body as { fresh?: boolean }).fresh)
  return i < 0 ? { entries, seq: 0 } : { entries: entries.slice(i), seq: entries[i]!.seq }
}
