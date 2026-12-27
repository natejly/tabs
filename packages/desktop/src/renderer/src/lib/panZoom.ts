// The arithmetic of a picture in a window: `s` is its scale (1 = natural size), x and y where its corner sits.
export interface View { s: number; x: number; y: number }
export interface Size { w: number; h: number }
export const FIT_MARGIN = 24, KEY_STEP = 48

export function fitView(img: Size, box: Size): View {
  const s = Math.max(0.01, Math.min((box.w - FIT_MARGIN * 2) / img.w, (box.h - FIT_MARGIN * 2) / img.h))
  return { s, x: (box.w - img.w * s) / 2, y: (box.h - img.h * s) / 2 }
}
/** Never loses the picture: at least a key step of it stays inside the window. */
export function panBy(v: View, dx: number, dy: number, img: Size, box: Size): View {
  const keep = (at: number, size: number, room: number) => Math.min(room - Math.min(KEY_STEP, size), Math.max(Math.min(KEY_STEP, size) - size, at))
  return { s: v.s, x: keep(v.x + dx, img.w * v.s, box.w), y: keep(v.y + dy, img.h * v.s, box.h) }
}
/** Scale by `factor` with the point (px, py) of the window staying put, between half of fit and 8x. */
export function zoomAt(v: View, factor: number, px: number, py: number, img: Size, box: Size): View {
  const fit = fitView(img, box).s
  const s = Math.min(Math.max(8, fit), Math.max(fit * 0.5, v.s * factor)), k = s / v.s
  return panBy({ s, x: px - (px - v.x) * k, y: py - (py - v.y) * k }, 0, 0, img, box)
}
