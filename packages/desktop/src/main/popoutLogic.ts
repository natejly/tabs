export type Rect = { x: number; y: number; width: number; height: number }
export const POP_MIN = { width: 420, height: 320 }
export const POP_DEFAULT = { width: 960, height: 720 }
const MAX_SAVED = 50

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isRect = (v: unknown): v is Rect => !!v && typeof v === 'object' && num((v as Rect).x) && num((v as Rect).y) && num((v as Rect).width) && num((v as Rect).height)

/** Saved bounds for an item, else the last-used ones (`_last`), else null. */
export function savedBounds(file: Record<string, unknown>, key: string): Rect | null {
  const r = file[key] ?? file._last
  return isRect(r) ? r : null
}

/** Records the item's bounds and the last-used fallback; keeps at most MAX_SAVED items (oldest dropped). */
export function withBounds(file: Record<string, unknown>, key: string, b: Rect): Record<string, Rect> {
  const out: Record<string, Rect> = {}
  for (const [k, v] of Object.entries(file)) if (k !== key && k !== '_last' && isRect(v)) out[k] = v
  const keys = Object.keys(out).slice(-(MAX_SAVED - 1))
  const trimmed: Record<string, Rect> = {}
  for (const k of keys) trimmed[k] = out[k]!
  trimmed[key] = b
  trimmed._last = b
  return trimmed
}

/** Fits saved bounds onto a display: size within [min, work area], position so the window is fully inside the display it overlaps most (else the nearest). Null saved: default size, centered on the first display. */
export function clampBounds(saved: Rect | null, areas: Rect[]): Rect {
  const wa = areas[0] ?? { x: 0, y: 0, width: 1440, height: 900 }
  if (!saved) {
    const width = Math.min(POP_DEFAULT.width, wa.width), height = Math.min(POP_DEFAULT.height, wa.height)
    return { x: Math.round(wa.x + (wa.width - width) / 2), y: Math.round(wa.y + (wa.height - height) / 2), width, height }
  }
  const overlap = (a: Rect) => Math.max(0, Math.min(saved.x + saved.width, a.x + a.width) - Math.max(saved.x, a.x)) * Math.max(0, Math.min(saved.y + saved.height, a.y + a.height) - Math.max(saved.y, a.y))
  const dist = (a: Rect) => Math.hypot(Math.max(a.x - (saved.x + saved.width), 0, saved.x - (a.x + a.width)), Math.max(a.y - (saved.y + saved.height), 0, saved.y - (a.y + a.height)))
  const area = areas.reduce((best, a) => (overlap(a) > overlap(best) || (overlap(a) === overlap(best) && overlap(best) === 0 && dist(a) < dist(best)) ? a : best), wa)
  const width = Math.round(Math.min(Math.max(saved.width, POP_MIN.width), area.width))
  const height = Math.round(Math.min(Math.max(saved.height, POP_MIN.height), area.height))
  return {
    x: Math.round(Math.min(Math.max(saved.x, area.x), area.x + area.width - width)),
    y: Math.round(Math.min(Math.max(saved.y, area.y), area.y + area.height - height)),
    width, height,
  }
}
