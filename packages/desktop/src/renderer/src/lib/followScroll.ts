/** Follow-the-bottom decision for a scroll log. Programmatic pins only ever move down (or clamp to the bottom), so any upward move that
 *  leaves the bottom is the reader; it must un-follow even inside the slack, or the next streamed chunk re-pins them. */
export function nextFollow(o: { following: boolean; prevTop: number; top: number; distance: number; upIntent?: boolean; slack?: number }): boolean {
  if (o.upIntent) return false
  if (o.distance <= 1) return true
  if (o.top < o.prevTop) return false
  if (o.following && o.top > o.prevTop) return true // the reader cannot leave the bottom by going down: it is scroll anchoring, in a frame where the text also grew
  if (o.top === o.prevTop) return o.following && o.distance < (o.slack ?? 80)
  return o.distance < (o.slack ?? 80)
}

type Scroller = { scrollHeight: number; clientHeight: number; scrollTop?: number; parentElement?: Scroller | null }

/** A nested scroller (code block, table, math) between the target and the log that can still scroll up eats the gesture; the log never moves. */
function nestedEatsUp(target: Scroller | null | undefined, log: Scroller): boolean {
  for (let n = target; n && n !== log; n = n.parentElement) if (n.scrollHeight > n.clientHeight && (n.scrollTop ?? 0) > 0) return true
  return false
}

/** A wheel gesture that will scroll the log up: vertical-dominant, the log overflows, and no nested scroller consumes it. */
export const wheelUp = (e: { deltaY: number; deltaX?: number; target?: unknown }, el: Scroller): boolean =>
  e.deltaY < 0 && Math.abs(e.deltaX ?? 0) <= -e.deltaY && el.scrollHeight > el.clientHeight && !nestedEatsUp(e.target as Scroller | null, el)

/** A touch drag that scrolls the log up (the finger moves down); same nested-scroller rule. */
export const touchUp = (startY: number, y: number, target: unknown, el: Scroller): boolean =>
  y - startY > 4 && el.scrollHeight > el.clientHeight && !nestedEatsUp(target as Scroller | null, el)
