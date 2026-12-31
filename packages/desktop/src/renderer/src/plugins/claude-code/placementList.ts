import type { PlacementComputer, PlacementProfile } from '@tabs/protocol'

/** The list as shown: the profile's own order, then computers it does not name yet. */
export function rankedComputers(p: PlacementProfile, ids: readonly string[]): PlacementComputer[] {
  return [...p.computers, ...ids.filter((id) => !p.computers.some((c) => c.id === id)).map((id) => ({ id }))]
}
export function moved<T>(l: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by
  if (to < 0 || to >= l.length) return [...l]
  const out = [...l]
  ;[out[from], out[to]] = [out[to]!, out[from]!]
  return out
}
