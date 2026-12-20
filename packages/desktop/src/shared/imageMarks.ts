/** Marks drawn on an attached image before it is sent (T3 composer-chat-32: freehand, arrow, text; colours theme, red, orange, green, white, black). Coordinates are image pixels. */
export type Pt = readonly [number, number]
export type Mark =
  | { k: 'pen'; c: string; w: number; p: Pt[] }
  | { k: 'arrow'; c: string; w: number; a: Pt; b: Pt }
  | { k: 'text'; c: string; x: number; y: number; s: string; size: number }

export const MARK_COLORS = ['theme', 'red', 'orange', 'green', 'white', 'black'] as const
export type MarkColor = (typeof MARK_COLORS)[number]
export const MARK_HEX: Record<Exclude<MarkColor, 'theme'>, string> = { red: '#ef4444', orange: '#f97316', green: '#22c55e', white: '#ffffff', black: '#000000' }

/** Stroke width and text size that read the same on a 400 px and a 2000 px picture. */
export const markWidth = (imgW: number): number => Math.max(3, Math.round(imgW / 300))
export const textSize = (imgW: number): number => Math.max(16, Math.round(imgW / 36))

/** The two barbs of an arrow head at `b`, pointing away from `a`: [left, right]. Null for a zero-length arrow. */
export function arrowHead(a: Pt, b: Pt, w: number): [Pt, Pt] | null {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  if (Math.hypot(dx, dy) < 1) return null
  const ang = Math.atan2(dy, dx), len = w * 5, spread = Math.PI / 7
  return [
    [b[0] - len * Math.cos(ang - spread), b[1] - len * Math.sin(ang - spread)],
    [b[0] - len * Math.cos(ang + spread), b[1] - len * Math.sin(ang + spread)],
  ]
}

/** Paints the marks onto any 2D context (the editor's canvas and the flattened copy share this). */
export function paintMarks(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, marks: readonly Mark[]): void {
  g.lineCap = 'round'; g.lineJoin = 'round'
  for (const m of marks) {
    if (m.k === 'text') {
      g.font = `600 ${m.size}px -apple-system, system-ui, sans-serif`; g.textBaseline = 'top'
      g.lineWidth = Math.max(2, m.size / 6); g.strokeStyle = m.c === '#ffffff' ? '#000000' : '#ffffff'; g.strokeText(m.s, m.x, m.y) // a halo keeps the label legible on any picture
      g.fillStyle = m.c; g.fillText(m.s, m.x, m.y)
      continue
    }
    g.strokeStyle = m.c; g.lineWidth = m.w; g.beginPath()
    if (m.k === 'pen') { m.p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); if (m.p.length === 1) g.lineTo(m.p[0]![0] + 0.01, m.p[0]![1]) }
    else {
      g.moveTo(m.a[0], m.a[1]); g.lineTo(m.b[0], m.b[1])
      const h = arrowHead(m.a, m.b, m.w)
      if (h) { g.moveTo(h[0][0], h[0][1]); g.lineTo(m.b[0], m.b[1]); g.lineTo(h[1][0], h[1][1]) }
    }
    g.stroke()
  }
}
