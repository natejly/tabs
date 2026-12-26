// Point-and-ask, host side: strict parsing of what the (untrusted) canvas frame reports, and the geometry that maps it onto the surface.

export interface PointRect { x: number; y: number; w: number; h: number }
/** One element the owner pointed at, as the frame reports it. */
export interface PointInfo { sel: string; tag: string; kind: string; name: string; role: string; aria: string; text: string; rect: PointRect }
export interface OutlineItem { sel: string; label: string }
export type PointMsg =
  | ({ t: 'canvas-point' } & PointInfo)
  | { t: 'canvas-point-rect'; rect: PointRect }
  | { t: 'canvas-point-ready' }
  | { t: 'canvas-point-exit' }
  | { t: 'canvas-outline'; items: OutlineItem[] }
  | { t: 'canvas-point-pin'; n: number }
  | { t: 'canvas-point-missing'; gone: number[] }
  | { t: 'canvas-selection'; text: string; rect: PointRect }
/** The owner's note on one element, kept until it is sent. `version` is the canvas version it was made on. */
export interface PointPin { sel: string; tag: string; kind: string; name: string; role: string; text: string; note: string; version: number }
export const MAX_PINS = 10

export const POINT_LIMITS = { sel: 300, tag: 32, kind: 24, name: 100, role: 40, aria: 100, text: 200, label: 120, items: 40, coord: 1e5, selection: 1000, note: 1000 } as const

const str = (v: unknown, max: number, min = 0): string | null => (typeof v === 'string' && v.length >= min && v.length <= max ? v : null)
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null)

export function parseRect(v: unknown): PointRect | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const c = POINT_LIMITS.coord
  const x = num(r.x, -c, c), y = num(r.y, -c, c), w = num(r.w, 0, c), h = num(r.h, 0, c)
  return x === null || y === null || w === null || h === null ? null : { x, y, w, h }
}

/** A malformed or oversized message is dropped whole, never trimmed: nothing the frame says is trusted. */
export function parsePointMsg(m: Record<string, unknown>): PointMsg | null {
  const L = POINT_LIMITS
  switch (m.t) {
    case 'canvas-point-ready': return { t: 'canvas-point-ready' }
    case 'canvas-point-exit': return { t: 'canvas-point-exit' }
    case 'canvas-point-rect': { const rect = parseRect(m.rect); return rect ? { t: 'canvas-point-rect', rect } : null }
    case 'canvas-point-pin': { const n = num(m.n, 1, MAX_PINS); return n === null ? null : { t: 'canvas-point-pin', n } }
    case 'canvas-point-missing': return Array.isArray(m.gone) && m.gone.length <= MAX_PINS && m.gone.every((n) => num(n, 1, MAX_PINS) !== null) ? { t: 'canvas-point-missing', gone: m.gone as number[] } : null
    case 'canvas-selection': { const text = str(m.text, L.selection), rect = parseRect(m.rect); return text === null || !rect ? null : { t: 'canvas-selection', text, rect } }
    case 'canvas-outline': {
      if (!Array.isArray(m.items) || m.items.length > L.items) return null
      const items: OutlineItem[] = []
      for (const it of m.items) {
        const o = it as Record<string, unknown> | null
        const sel = o && str(o.sel, L.sel, 1), label = o && str(o.label, L.label, 1)
        if (!sel || !label) return null
        items.push({ sel, label })
      }
      return { t: 'canvas-outline', items }
    }
    case 'canvas-point': {
      const tag = str(m.tag, L.tag, 1)
      const sel = str(m.sel, L.sel, 1), kind = str(m.kind, L.kind, 1), name = str(m.name, L.name), role = str(m.role, L.role), aria = str(m.aria, L.aria), text = str(m.text, L.text), rect = parseRect(m.rect)
      if (!tag || !/^[a-z][a-z0-9-]*$/.test(tag) || sel === null || kind === null || name === null || role === null || aria === null || text === null || !rect) return null
      return { t: 'canvas-point', sel, tag, kind, name, role, aria, text, rect }
    }
    default: return null
  }
}

/** A rect in frame pixels to the surface's pixels: the frame is laid out at 1/z of the surface and scaled by z from the top-left. */
export const rectToSurface = (r: PointRect, z: number): PointRect => ({ x: r.x * z, y: r.y * z, w: r.w * z, h: r.h * z })

/** Where the composer sits: below the element (above when there is no room), left edge aligned and clamped inside the surface. */
export function placePopover(r: PointRect, area: { w: number; h: number }, pop: { w: number; h: number }, gap = 12): { left: number; top: number; above: boolean } {
  const below = r.y + r.h + gap
  const above = below + pop.h > area.h && r.y - gap - pop.h >= 0
  const top = above ? r.y - gap - pop.h : Math.max(0, Math.min(below, area.h - pop.h))
  return { left: Math.max(0, Math.min(r.x, area.w - pop.w)), top, above }
}

/** "the Flights card": what the pointed element is, for the chat line. */
// The frame names its own elements, and these go out as the owner's words: never more than one line.
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
export const describePoint = (p: Pick<PointInfo, 'kind' | 'name' | 'tag'>): string => oneLine(p.name ? `the ${p.name} ${p.kind}` : `the ${p.kind || p.tag}`)
/** The visible line the owner's message starts with. */
export const pointLine = (p: Pick<PointInfo, 'kind' | 'name' | 'tag'>, title: string, ask: string): string => `About ${describePoint(p)} on ${oneLine(title)}: ${ask.trim()}`

/** One send: a line per note, in pin order. */
export const pinsLine = (pins: readonly PointPin[], title: string): string => pins.map((p) => pointLine(p, title, p.note)).join('\n')
/** `point` for one element, `points` for several. */
export function pointedRef(pins: readonly PointPin[]) {
  const els = pins.map(({ sel, tag, kind, name, role, text }) => ({ sel, tag, kind, name, role, text }))
  return els.length === 1 ? { point: els[0]! } : { points: els }
}
/** Saved notes, read back: anything that is not a whole note is dropped. */
export function parsePins(raw: unknown): PointPin[] {
  if (!Array.isArray(raw)) return []
  const L = POINT_LIMITS
  return raw.flatMap((r): PointPin[] => {
    const o = (r ?? {}) as Record<string, unknown>
    const sel = str(o.sel, L.sel, 1), tag = str(o.tag, L.tag, 1), kind = str(o.kind, L.kind, 1), name = str(o.name, L.name), role = str(o.role, L.role), text = str(o.text, L.text), note = str(o.note, L.note, 1), version = num(o.version, 0, 1e9)
    return sel && tag && kind && name !== null && role !== null && text !== null && note && version !== null ? [{ sel, tag, kind, name, role, text, note, version }] : []
  }).slice(0, MAX_PINS)
}
