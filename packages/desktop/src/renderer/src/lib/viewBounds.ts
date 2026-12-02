/** Where a page's view goes: pure math, so the Stage's split, divider and zoom cases are testable without a DOM. */
export interface Box { left: number; top: number; width: number; height: number }
export interface Rect { left: number; top: number; width: number; height: number }

/**
 * `r` (a viewport rect) in the layer's own CSS pixels. `layer` is its viewport rect, `layoutW` its offsetWidth: compact text size sets CSS `zoom` on <html>,
 * so rendered size over layout size is the zoom factor k. Integers, clamped to the layer (a pane dragged past the edge never spills out), never negative.
 */
export function boundsIn(r: Rect, layer: Rect, layoutW: number, layoutH = layer.height): Box {
  const k = layoutW > 0 ? layer.width / layoutW : 1
  const kh = layoutH > 0 && layer.height > 0 ? layer.height / layoutH : k
  const W = Math.round(layer.width / k), H = Math.round(layer.height / kh)
  const left = Math.min(W, Math.max(0, Math.round((r.left - layer.left) / k))), top = Math.min(H, Math.max(0, Math.round((r.top - layer.top) / kh)))
  const right = Math.min(W, Math.round((r.left + r.width - layer.left) / k)), bottom = Math.min(H, Math.round((r.top + r.height - layer.top) / kh))
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

export const sameBox = (a: Box | null, b: Box | null): boolean => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height)
