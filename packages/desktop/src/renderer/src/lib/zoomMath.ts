/** Zoom and pan state of the image viewer: scale, and the offset of the image centre from the stage centre (px). */
export interface View { s: number; x: number; y: number }
export const clampZoom = (s: number): number => Math.min(8, Math.max(1, s))
/** Zoom to `next` keeping the point under the cursor (dx, dy from the stage centre) fixed. At 1x the image recentres. */
export function zoomAt(v: View, next: number, dx: number, dy: number): View {
  const s = clampZoom(next)
  if (s === 1) return { s, x: 0, y: 0 }
  const k = s / v.s
  return { s, x: dx - (dx - v.x) * k, y: dy - (dy - v.y) * k }
}
