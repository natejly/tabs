/** Pure geometry of the floating preview (a browser tab as a mini player over the chat): size limits, where it starts, keeping it inside the area and clear of the composer. */
export interface FBox { x: number; y: number; w: number; h: number }
export interface Area { w: number; h: number }
export type FEdges = { l?: boolean; r?: boolean; t?: boolean; b?: boolean }
export const FLOAT = { w: 320, h: 200, minW: 240, minH: 150, gap: 12 }
export const FLOAT_KEY = 'boathouse.floatPreview'

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))

/** Keeps the box inside the area and above the bottom `reserve` px (the composer); never under the minimum unless the area is smaller. */
export function clampFloat(b: FBox, area: Area, reserve = 0): FBox {
  const usableH = Math.max(0, area.h - reserve)
  const w = clamp(b.w, Math.min(FLOAT.minW, area.w), area.w)
  const h = clamp(b.h, Math.min(FLOAT.minH, usableH), usableH)
  return { w, h, x: clamp(b.x, 0, area.w - w), y: clamp(b.y, 0, usableH - h) }
}

/** First spot: bottom-right of the area, a gap above the composer. */
export const defaultFloat = (area: Area, reserve = 0): FBox => clampFloat({ w: FLOAT.w, h: FLOAT.h, x: area.w - FLOAT.w - FLOAT.gap, y: area.h - reserve - FLOAT.h - FLOAT.gap }, area, reserve)

/** Drags `edges` of `start` by dx, dy: the opposite edges stay put, and a box held at its minimum does not slide. */
export function resizeFloat(start: FBox, edges: FEdges, dx: number, dy: number, area: Area, reserve = 0): FBox {
  const right = start.x + start.w, bottom = start.y + start.h, usableH = Math.max(0, area.h - reserve)
  let x = start.x, y = start.y, w = start.w, h = start.h
  if (edges.r) w = clamp(start.w + dx, Math.min(FLOAT.minW, area.w), area.w - start.x)
  if (edges.l) { w = clamp(start.w - dx, Math.min(FLOAT.minW, area.w), right); x = right - w }
  if (edges.b) h = clamp(start.h + dy, Math.min(FLOAT.minH, usableH), usableH - start.y)
  if (edges.t) { h = clamp(start.h - dy, Math.min(FLOAT.minH, usableH), bottom); y = bottom - h }
  return clampFloat({ x, y, w, h }, area, reserve)
}

/** The stored box, or null for anything unusable. */
export function parseFloat_(raw: string | null): FBox | null {
  try {
    const o = JSON.parse(raw ?? '')
    return num(o?.x) && num(o?.y) && num(o?.w) && num(o?.h) && o.w > 0 && o.h > 0 ? { x: o.x, y: o.y, w: o.w, h: o.h } : null
  } catch { return null }
}
