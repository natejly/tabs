/**
 * Cut a composer placeholder to the room in the box. A textarea placeholder cannot take text-overflow, so a hint wider than the box would clip mid-word.
 * `keep` is the leading part that must never be shortened ("Message <name>"): only the hint after it is cut or dropped.
 * If `keep` alone is wider than the room it is returned whole and the browser clips it.
 * `width` measures a string in the box's font.
 */
export function fitPlaceholder(full: string, room: number, width: (s: string) => number, keep = ''): string | undefined {
  if (room <= 0 || width(full) <= room) return undefined
  const head = keep && full.startsWith(keep) ? keep : ''
  if (head && width(head) > room) return head
  const rest = full.slice(head.length)
  let lo = 0, hi = rest.length
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1
    if (width(`${head}${rest.slice(0, m).trimEnd()}…`) <= room) lo = m
    else hi = m - 1
  }
  if (lo === 0 && head) return head
  return `${head}${rest.slice(0, lo).trimEnd()}…`
}
