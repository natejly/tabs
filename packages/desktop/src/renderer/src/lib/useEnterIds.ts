import { useRef } from 'react'

const HOLD_MS = 1000

/**
 * Ids that joined `ids` after the list first had content. The first non-empty list is the baseline (opening a long list,
 * or its data arriving late, animates nothing); a later arrival is "entering" for HOLD_MS so its row can fade in once.
 * Re-renders keep the same answer, so the CSS animation is never restarted by them.
 */
export function useEnterIds(ids: readonly string[]): ReadonlySet<string> {
  const known = useRef<Set<string> | null>(null)
  const entered = useRef(new Map<string, number>())
  const now = Date.now()
  if (known.current === null) {
    if (ids.length > 0) known.current = new Set(ids)
    return EMPTY
  }
  for (const id of ids) if (!known.current.has(id)) { known.current.add(id); entered.current.set(id, now + HOLD_MS) }
  for (const [id, until] of entered.current) if (until < now) entered.current.delete(id)
  return entered.current.size > 0 ? new Set(entered.current.keys()) : EMPTY
}
const EMPTY: ReadonlySet<string> = new Set()
