/** Follow-the-bottom decision for a scroll log. Programmatic pins only ever move down (or clamp to the bottom), so any upward move that
 *  leaves the bottom is the reader; it must un-follow even inside the slack, or the next streamed chunk re-pins them. */
export function nextFollow(o: { following: boolean; prevTop: number; top: number; distance: number; upIntent?: boolean; slack?: number }): boolean {
  if (o.upIntent) return false
  if (o.distance <= 1) return true
  if (o.top < o.prevTop) return false
  if (o.top === o.prevTop) return o.following && o.distance < (o.slack ?? 80)
  return o.distance < (o.slack ?? 80)
}

/** A wheel/key gesture that scrolls up, on a log that actually overflows. */
export const wheelUp = (e: { deltaY: number }, el: { scrollHeight: number; clientHeight: number }): boolean => e.deltaY < 0 && el.scrollHeight > el.clientHeight
