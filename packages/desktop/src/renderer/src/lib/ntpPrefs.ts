/** What the New tab page shows: the parts the owner switched off. Kept per computer. */
export type NtpPart = 'coding' | 'running' | 'library' | 'servers'
export const NTP_PARTS: readonly NtpPart[] = ['coding', 'running', 'library', 'servers']
export interface NtpPrefs { off: NtpPart[] }

/** Read back from storage, forced to its shape. */
export const cleanNtp = (raw: unknown): NtpPrefs => {
  const off = (raw as { off?: unknown } | null)?.off
  return { off: NTP_PARTS.filter((p) => Array.isArray(off) && off.includes(p)) }
}
export const togglePart = (p: NtpPrefs, part: NtpPart): NtpPrefs => ({ off: p.off.includes(part) ? p.off.filter((x) => x !== part) : [...p.off, part] })

const KEY = 'boathouse.ntp'
const stored = (): unknown => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }
export const readNtp = (): NtpPrefs => cleanNtp(stored())
/** Anything else in the row stays (the site shortcuts an earlier version kept there). */
export const writeNtp = (p: NtpPrefs): void => { try { localStorage.setItem(KEY, JSON.stringify({ ...(stored() as object | null), ...p })) } catch { /* quota: the change lasts until the tab closes */ } }
/** Other New tabs and windows follow a change (the storage event never fires in the window that wrote it). */
export function onNtp(f: () => void): () => void {
  const h = (e: StorageEvent) => { if (e.key === KEY) f() }
  window.addEventListener('storage', h)
  return () => window.removeEventListener('storage', h)
}

/** Arrow keys over a grid of tiles: the nearest box in that direction, or the same index at the edge. Boxes are in reading order. */
export function gridStep(boxes: { x: number; y: number; w: number; h: number }[], i: number, dir: 'left' | 'right' | 'up' | 'down'): number {
  if (!boxes.length) return -1
  if (i < 0) return dir === 'up' ? boxes.length - 1 : 0
  if (dir === 'left' || dir === 'right') return Math.min(boxes.length - 1, Math.max(0, i + (dir === 'left' ? -1 : 1)))
  const a = boxes[i]!, cx = a.x + a.w / 2, sign = dir === 'down' ? 1 : -1
  let best = i, score = Infinity
  boxes.forEach((b, j) => {
    const dy = sign * (b.y - a.y)
    if (j === i || dy < a.h / 2) return // same line
    const s = dy * 4 + Math.abs(b.x + b.w / 2 - cx) // the next line first, then the closest column
    if (s < score) { score = s; best = j }
  })
  return best
}
