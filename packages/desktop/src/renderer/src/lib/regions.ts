/** Window regions for Left/Right: the list rail, each chat (split tile or the single chat), the right panel. Pure ordering and stepping. */
export type RegionBox = { id: string; x: number; y: number }

/** Region ids left to right (top to bottom within a column); split tiles row-major (a 2x2 grid goes A B, then C D) between the rail and panel. */
export const orderRegions = (boxes: RegionBox[]): string[] => {
  const col = (b: RegionBox) => (b.id === 'rail' ? 0 : b.id === 'panel' ? 2 : 1)
  const tile = (a: RegionBox, b: RegionBox) => (Math.abs(a.y - b.y) > 8 ? a.y - b.y : a.x - b.x) // 8px: tile edges may differ by a border
  return [...boxes].sort((a, b) => col(a) - col(b) || (col(a) === 1 ? tile(a, b) : a.x - b.x || a.y - b.y)).map((b) => b.id)
}

/** Neighbour of `cur`; no wrapping, undefined at an edge or when `cur` is not a region. */
export function stepRegion(ids: string[], cur: string, dir: 1 | -1): string | undefined {
  const i = ids.indexOf(cur)
  return i < 0 ? undefined : ids[i + dir]
}

/** Index Up/Down/Home/End lands on in a list (clamped, no wrapping): the first item when nothing is current. */
export function itemIndex(cur: number, len: number, to: 1 | -1 | 'first' | 'last'): number {
  if (!len) return -1
  if (to === 'first') return 0
  if (to === 'last') return len - 1
  return cur < 0 ? 0 : Math.min(len - 1, Math.max(0, cur + to))
}
