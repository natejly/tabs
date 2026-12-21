/** Which foot buttons of the Bot rail stay on the rail and which go into the "More" tile when the window is short. Pure, so the rule is tested without a window. */

/** One foot tile is 44 px tall with a 4 px gap. */
export const FOOT_TILE = 44
export const FOOT_GAP = 4
/** The Bot list keeps at least this much height (two tiles): the footer gives way first. */
export const LIST_MIN = 112
/** A non-empty pinned-sites dock keeps this much height, so its sites stay reachable. */
export const DOCK_MIN = 56
/** Padding under the foot. */
export const FOOT_PAD = 12

/** How many foot tiles fit in `room` px (tiles and gaps, no padding). */
export const footSlots = (room: number): number => Math.max(0, Math.floor((room + FOOT_GAP) / (FOOT_TILE + FOOT_GAP)))

/**
 * `ids` are the foot items in rail order. `dropOrder` lists the ids that may leave the rail, first to leave first; any id not in it (Search, Settings, the bell) stays.
 * `reserved` counts slots held for items that are never in the list (the bell appears from inside a plugin). When something has to leave, the More tile takes one slot itself.
 */
export function fitFoot(ids: string[], dropOrder: string[], slots: number, reserved = 0): { shown: string[]; more: string[] } {
  const droppable = dropOrder.filter((d) => ids.includes(d))
  const gone: string[] = []
  const count = () => ids.length - gone.length + reserved + (gone.length ? 1 : 0)
  while (count() > slots && gone.length < droppable.length) gone.push(droppable[gone.length]!)
  return { shown: ids.filter((i) => !gone.includes(i)), more: gone }
}
