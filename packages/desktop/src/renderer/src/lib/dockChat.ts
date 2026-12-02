/** Pure logic for the full-view floating chat beside the right-edge dock: its size box, resizing and the persisted bits. */
export interface ChatBox { w: number; h: number; /** gap between the window's bottom edge and the bottom of the Stage */ b: number }
export type Bounds = { w: number; h: number }
export type Edges = { l?: boolean; t?: boolean; b?: boolean }
export const MIN_BOX = { w: 320, h: 360 }
export const DEFAULT_BOX: ChatBox = { w: 380, h: 520, b: 16 }
export const BOX_KEY = 'boathouse.chatBox'
export const EXPAND_KEY = 'boathouse.chatExpanded' // the chat is a docked right sidebar of the Stage instead of the small window
export const POS_KEY = 'boathouse.chatPos' // where the floating window was dragged to (px from the Stage body's top-left); none = docked at the default right-side spot
export const SIDE_KEY = 'boathouse.chatSide'
export const SIDE = { def: 420, min: 320, maxFrac: 0.6 }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))

/** Keeps the box inside the bounds (also after the window shrinks); never smaller than the minimum unless the bounds are. */
export function clampBox(box: ChatBox, bounds: Bounds): ChatBox {
  const w = clamp(box.w, Math.min(MIN_BOX.w, bounds.w), bounds.w)
  const h = clamp(box.h, Math.min(MIN_BOX.h, bounds.h), bounds.h)
  return { w, h, b: clamp(box.b, 0, bounds.h - h) }
}

/** The default box fitted to the bounds. */
export const defaultBox = (bounds: Bounds): ChatBox => clampBox(DEFAULT_BOX, bounds)

/** Reads the stored box; anything unusable is null. */
export function parseBox(raw: string | null): ChatBox | null {
  try {
    const o = JSON.parse(raw ?? '')
    return num(o?.w) && num(o?.h) && num(o?.b) && o.w > 0 && o.h > 0 && o.b >= 0 ? { w: o.w, h: o.h, b: o.b } : null
  } catch { return null }
}
export const parseExpanded = (raw: string | null): boolean => raw === '1'
/** The docked sidebar's width: at least the minimum, at most 60% of the Stage body (the minimum wins on a tiny one). */
export const clampSide = (w: number | null, body: number): number => clamp(w ?? SIDE.def, SIDE.min, Math.max(SIDE.min, Math.floor(body * SIDE.maxFrac)))
export const parseSide = (raw: string | null): number | null => { const n = Number(raw); return raw && Number.isFinite(n) && n > 0 ? n : null }

/** The window is anchored at the right (beside the dock): the left edge changes its width, the top edge its height (bottom fixed), the bottom edge its height and gap (top fixed). dx and dy are the pointer travel since the press. */
export function resizeBox(start: ChatBox, edges: Edges, dx: number, dy: number, bounds: Bounds): ChatBox {
  let { w, h, b } = start
  if (edges.l) w = clamp(start.w - dx, Math.min(MIN_BOX.w, bounds.w), bounds.w)
  if (edges.t) h = clamp(start.h - dy, Math.min(MIN_BOX.h, bounds.h), bounds.h - b)
  if (edges.b) {
    const top = start.b + start.h
    h = clamp(start.h + dy, Math.min(MIN_BOX.h, bounds.h), Math.min(top, bounds.h))
    b = top - h
  }
  return clampBox({ w, h, b }, bounds)
}

export const WIN = { h: 560, gap: 16 } // the full-view chat window: default height, and its gap to the Stage's bottom
export type WinRect = { top: number; height: number }
/** The window's vertical rect inside a Stage `stageH` tall: bottom at the Stage bottom minus the gap, height min(560, Stage minus both gaps). */
export function windowRect(stageH: number): WinRect {
  const height = Math.max(0, Math.min(WIN.h, stageH - 2 * WIN.gap))
  return { top: stageH - WIN.gap - height, height }
}

export type Pos = { x: number; y: number }
/** Keeps a dragged window's top-left so the whole window (w x h) stays inside the area (the Stage body). */
export const clampPos = (p: Pos, size: Bounds, area: Bounds): Pos => ({ x: clamp(p.x, 0, area.w - size.w), y: clamp(p.y, 0, area.h - size.h) })
export function parsePos(raw: string | null): Pos | null {
  try { const o = JSON.parse(raw ?? ''); return num(o?.x) && num(o?.y) ? { x: o.x, y: o.y } : null } catch { return null }
}
