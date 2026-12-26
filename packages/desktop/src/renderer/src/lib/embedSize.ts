// Size of an inline canvas/html embed, remembered per item id. Pure so the drag math is testable.
export type EmbedSize = { h: number; w?: number }
export const MIN_H = 200, MAX_H = 1200, MIN_W = 240
const FALLBACK_VIEWPORT = 900 // SSR / tests
const key = (id: string) => `boathouse.embedSize.${id}`

export const defaultEmbedHeight = (viewportH = FALLBACK_VIEWPORT): number => Math.min(MAX_H, Math.max(MIN_H, Math.round(0.7 * viewportH)))

/** Chat canvas card: follow the content between a small floor and the default (70% viewport) cap. */
export const AUTO_MIN_H = 120
export const autoCanvasHeight = (contentH: number, viewportH = FALLBACK_VIEWPORT): number => Math.min(defaultEmbedHeight(viewportH), Math.max(AUTO_MIN_H, Math.ceil(contentH)))

// The last measured content height of a card, so one that is drawn again starts at its old size instead of jumping.
const HEIGHTS = 'boathouse.cardHeights', KEPT = 200
let heights: Map<string, number> | null = null
const heightMap = (): Map<string, number> => {
  if (heights) return heights
  try { heights = new Map((JSON.parse(localStorage.getItem(HEIGHTS) ?? '[]') as [string, number][]).filter(([k, h]) => typeof k === 'string' && Number.isFinite(h) && h > 0)) } catch { heights = new Map() }
  return heights
}
export const recallHeight = (key: string): number | undefined => heightMap().get(key)
export function rememberHeight(key: string, h: number): void {
  const m = heightMap()
  if (!(h > 0) || m.get(key) === h) return
  m.delete(key); m.set(key, h) // newest last, so the oldest go first
  for (const k of m.keys()) { if (m.size <= KEPT) break; m.delete(k) }
  try { localStorage.setItem(HEIGHTS, JSON.stringify([...m])) } catch { /* memory only */ }
}
/** Forget the in-memory copy (tests: what a fresh window reads). */
export const reloadHeights = (): void => { heights = null }

/** h stays within [MIN_H, 95% of the viewport]; w (undefined = full width) within [MIN_W, container], dropped once it reaches the container. */
export function clampEmbedSize(s: EmbedSize, viewportH = FALLBACK_VIEWPORT, containerW?: number): EmbedSize {
  const h = Math.min(Math.max(MIN_H, Math.round(viewportH * 0.95)), Math.max(MIN_H, Math.round(s.h)))
  if (s.w === undefined || (containerW !== undefined && s.w >= containerW)) return { h }
  return { h, w: Math.max(MIN_W, containerW === undefined ? Math.round(s.w) : Math.min(containerW, Math.round(s.w))) }
}

/** Size after dragging the corner by (dx, dy) from `start`; start.w is the rendered width when still full-width. */
export const dragSize = (start: EmbedSize & { w: number }, dx: number, dy: number, viewportH?: number, containerW?: number): EmbedSize =>
  clampEmbedSize({ h: start.h + dy, w: start.w + dx }, viewportH, containerW)

export function loadEmbedSize(id: string): EmbedSize | null {
  try {
    const v = JSON.parse(localStorage.getItem(key(id)) ?? 'null')
    if (!v || typeof v.h !== 'number' || !isFinite(v.h) || (v.w !== undefined && (typeof v.w !== 'number' || !isFinite(v.w)))) return null
    return v.w === undefined ? { h: v.h } : { h: v.h, w: v.w }
  } catch { return null }
}
export function saveEmbedSize(id: string, s: EmbedSize): void {
  try { localStorage.setItem(key(id), JSON.stringify(s)) } catch { /* storage unavailable */ }
}
export function clearEmbedSize(id: string): void {
  try { localStorage.removeItem(key(id)) } catch { /* storage unavailable */ }
}
