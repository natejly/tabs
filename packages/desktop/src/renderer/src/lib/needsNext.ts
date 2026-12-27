/** "Next thing that needs you": features register where they wait on the owner, one key walks them all. */
export interface Stop {
  /** The same thing from two sources has the same key (a coding session's approval is also its Bot's). */
  key: string
  /** 0: it waits for an answer. 1: it finished and was not read. */
  rank: 0 | 1
  /** Since when: the longest wait is first. */
  at: number
  /** The better way there, when two sources share a key. */
  prefer?: boolean
  /** Already in front, so the first press moves past it. */
  here?: boolean
  open(): void
}
type Source = () => Stop[] | Promise<Stop[]>
const sources = new Set<Source>()
export function addNeedsSource(s: Source): () => void { sources.add(s); return () => void sources.delete(s) }

let last = ''
/** Open the stop after the one opened last, wrapping. False when nothing waits. */
export async function goNext(): Promise<boolean> {
  const found = (await Promise.all([...sources].map((s) => Promise.resolve().then(s).catch(() => [] as Stop[])))).flat()
  const byKey = new Map<string, Stop>()
  for (const s of found) if (!byKey.has(s.key) || s.prefer) byKey.set(s.key, s)
  const all = [...byKey.values()].sort((a, b) => a.rank - b.rank || a.at - b.at)
  if (!all.length) return false
  const i = all.findIndex((s) => s.key === last)
  const next = i < 0 && all[0]!.here && all.length > 1 ? all[1]! : all[(i + 1) % all.length]!
  last = next.key
  next.open()
  return true
}
