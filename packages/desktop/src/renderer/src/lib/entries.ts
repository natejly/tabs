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
