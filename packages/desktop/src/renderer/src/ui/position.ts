/*
 * Overlay placement: put a floating box on one side of an anchor, flip to the opposite side when it does not fit, then shift it back inside the viewport.
 *
 * MIT-licensed parts (THIRD_PARTY_NOTICES.md); sources:
 * packages/core/src/Popover/usePopover.tsx and Layer/layerInset.ts. Those position with CSS anchor positioning and never in script
 * (its AGENTS.md rule); Electron 33 ships Chromium 130, which has no anchor positioning, so this is a small JS computation instead. See THIRD_PARTY_NOTICES.md.
 */
import { useLayoutEffect, useState, type RefObject } from 'react'

export type Side = 'top' | 'bottom' | 'left' | 'right'
export type Align = 'start' | 'center' | 'end'
export type Rect = { left: number; top: number; right: number; bottom: number }
export type Placement = { x: number; y: number; side: Side; maxHeight: number }

/** `transform-origin` for a `w` x `h` box placed at `p`: the point of it nearest the anchor's middle, so it opens out of what was clicked. */
export function originFor(p: Placement, a: Rect, w: number, h: number): string {
  const x = Math.round(Math.max(0, Math.min(w, (a.left + a.right) / 2 - p.x))), y = Math.round(Math.max(0, Math.min(h, (a.top + a.bottom) / 2 - p.y)))
  return p.side === 'bottom' ? `${x}px top` : p.side === 'top' ? `${x}px bottom` : p.side === 'right' ? `left ${y}px` : `right ${y}px`
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }

/** Room on `side` of the anchor inside the viewport (minus the edge padding and the gap). */
function room(a: Rect, vw: number, vh: number, side: Side, offset: number, pad: number): number {
  return side === 'top' ? a.top - offset - pad : side === 'bottom' ? vh - a.bottom - offset - pad : side === 'left' ? a.left - offset - pad : vw - a.right - offset - pad
}

/**
 * Where to put a `w` x `h` box. Prefers `side`; flips when it does not fit there and fits better (or at all) on the opposite side;
 * then shifts along the cross axis so the box stays `pad` px inside the viewport. `maxHeight` is what the box may grow to (scroll beyond that).
 * @example
 * computePosition({ anchor: rect, w: 200, h: 120, vw: innerWidth, vh: innerHeight, side: 'bottom' })
 */
export function computePosition(o: { anchor: Rect; w: number; h: number; vw: number; vh: number; side?: Side; align?: Align; offset?: number; pad?: number }): Placement {
  const { anchor: a, w, h, vw, vh } = o
  const offset = o.offset ?? 4, pad = o.pad ?? 8, align = o.align ?? 'start'
  const want = o.side ?? 'bottom'
  const fits = (s: Side) => room(a, vw, vh, s, offset, pad) >= (s === 'top' || s === 'bottom' ? h : w)
  const side = !fits(want) && (fits(OPPOSITE[want]) || room(a, vw, vh, OPPOSITE[want], offset, pad) > room(a, vw, vh, want, offset, pad)) ? OPPOSITE[want] : want
  let x: number, y: number
  if (side === 'top' || side === 'bottom') {
    y = side === 'bottom' ? a.bottom + offset : a.top - offset - h
    x = align === 'start' ? a.left : align === 'end' ? a.right - w : (a.left + a.right) / 2 - w / 2
  } else {
    x = side === 'right' ? a.right + offset : a.left - offset - w
    y = align === 'start' ? a.top : align === 'end' ? a.bottom - h : (a.top + a.bottom) / 2 - h / 2
  }
  x = Math.max(pad, Math.min(x, vw - w - pad))
  y = Math.max(pad, Math.min(y, vh - h - pad))
  const point = a.left === a.right && a.top === a.bottom // a right-click menu has no button to keep clear of: the clamp above slides it up, so it may use the whole height
  const maxHeight = Math.max(96, point ? vh - 2 * pad : side === 'top' ? a.top - offset - pad : side === 'bottom' ? vh - a.bottom - offset - pad : vh - 2 * pad)
  return { x, y, side, maxHeight }
}

const rectOf = (r: DOMRect): Rect => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })

/**
 * Measures `floating` and places it against `anchor` (an element ref or a fixed point for context menus); re-places on resize, scroll and size change.
 * Returns `null` until the first measurement, so render the floating box with `visibility: hidden` until then.
 * @example
 * const p = usePlacement(panelRef, anchorRef, { active: open, side: "bottom" })
 */
export function usePlacement(floating: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null> | { x: number; y: number }, o: { active: boolean; side?: Side; align?: Align; offset?: number; pad?: number; sameWidth?: boolean }): (Placement & { origin: string }) | null {
  const [p, setP] = useState<(Placement & { origin: string }) | null>(null)
  const isPoint = !('current' in anchor)
  const ax = isPoint ? anchor.x : 0, ay = isPoint ? anchor.y : 0
  useLayoutEffect(() => {
    if (!o.active) { setP(null); return }
    const f = floating.current
    if (!f) return
    const run = () => {
      const el = 'current' in anchor ? anchor.current : null
      const rect = el ? rectOf(el.getBoundingClientRect()) : { left: ax, top: ay, right: ax, bottom: ay }
      if (o.sameWidth && el) {
        const wide = rect.right - rect.left
        f.style.minWidth = `${wide}px`
        if (wide >= 320) f.style.maxWidth = `${wide}px` // a full field: the list ends where the field ends; a small select's list may still grow to its words
      }
      // the laid-out size: getBoundingClientRect is scaled down while the box is opening, which put a box above its anchor a few px over it
      const w = f.offsetWidth, h = Math.min(f.offsetHeight, f.scrollHeight)
      const at = computePosition({ anchor: rect, w, h, vw: window.innerWidth, vh: window.innerHeight, side: o.side, align: o.align, offset: el ? o.offset : 0, pad: o.pad })
      setP({ ...at, origin: originFor(at, rect, w, h) })
    }
    run()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(run) : null
    ro?.observe(f)
    window.addEventListener('resize', run)
    window.addEventListener('scroll', run, true)
    return () => { ro?.disconnect(); window.removeEventListener('resize', run); window.removeEventListener('scroll', run, true) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.active, o.side, o.align, o.offset, o.pad, o.sameWidth, ax, ay, floating, isPoint ? null : anchor])
  return p
}
