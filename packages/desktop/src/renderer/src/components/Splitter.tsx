import { useCallback, useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react'

export interface Pane { size: number; set(n: number): void; min: number; max: number; def: number; snapAt: number }

/** Sizes in (min, at) snap down to min, so a pane is either collapsed or at least `at` wide. */
export const snapSize = (n: number, min: number, at: number) => (n < at ? min : n)
/** A persisted pane size is usable only when it is finite and above the caller's floor. */
export const savedSize = (raw: string | null, fallback: number, min: number) => {
  const n = Number(raw)
  return Number.isFinite(n) && n >= min ? n : fallback
}

/** A pane size persisted in localStorage (try/catch) and re-clamped when the window resizes. `max` may depend on the window. */
export function usePane(key: string, def: number, min: number, max: () => number, snapAt = 0): Pane {
  const clamp = useCallback((n: number) => snapSize(Math.round(Math.min(Math.max(min, max()), Math.max(min, n))), min, snapAt), [min, max, snapAt])
  const [size, setSize] = useState(() => {
    try { return clamp(savedSize(localStorage.getItem(key), def, min)) } catch { return clamp(def) }
  })
  const [, tick] = useState(0)
  useEffect(() => { try { localStorage.setItem(key, String(size)) } catch { /* private mode etc. */ } }, [key, size])
  useEffect(() => {
    const on = () => { setSize((s) => clamp(s)); tick((t) => t + 1) }
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [clamp])
  return { size, set: (n) => setSize(clamp(n)), min, max: Math.max(min, max()), def: clamp(def), snapAt }
}

/**
 * Drag handle on one edge of a pane (the pane must be position: relative). `edge` is the pane edge it sits on:
 * 'left'/'top' grow the pane when dragged away from it, 'right'/'bottom' when dragged toward the far side.
 * Arrow keys step 16 px (Shift 64), Home/End jump to min/max (a pane with `snapAt` jumps from min straight to it), double-click resets to the default.
 */
export function Splitter({ pane, edge, label }: { pane: Pane; edge: 'left' | 'right' | 'top' | 'bottom'; label: string }) {
  const horiz = edge === 'left' || edge === 'right'
  const sign = edge === 'right' || edge === 'bottom' ? 1 : -1 // pointer moving +x/+y changes size by +sign
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.dataset.start = `${horiz ? e.clientX : e.clientY}:${pane.size}`
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const s = e.currentTarget.dataset.start
    if (!s || e.buttons !== 1) return
    const [p0, s0] = s.split(':').map(Number) as [number, number]
    pane.set(s0 + sign * ((horiz ? e.clientX : e.clientY) - p0))
  }
  const key = (e: KeyboardEvent) => {
    const k = e.key
    const grow = horiz ? (edge === 'right' ? 'ArrowRight' : 'ArrowLeft') : (edge === 'bottom' ? 'ArrowDown' : 'ArrowUp')
    const shrink = horiz ? (edge === 'right' ? 'ArrowLeft' : 'ArrowRight') : (edge === 'bottom' ? 'ArrowUp' : 'ArrowDown')
    const step = e.shiftKey ? 64 : 16
    if (k === grow) pane.set(pane.size < pane.snapAt ? pane.snapAt : pane.size + step)
    else if (k === shrink) pane.set(pane.size - step)
    else if (k === 'Home') pane.set(pane.min)
    else if (k === 'End') pane.set(pane.max)
    else return
    e.preventDefault()
  }
  return (
    <div className={`splitter ${edge}`} role="separator" aria-orientation={horiz ? 'vertical' : 'horizontal'} aria-label={label} tabIndex={0}
      aria-valuenow={pane.size} aria-valuemin={pane.min} aria-valuemax={pane.max}
      onPointerDown={down} onPointerMove={move} onPointerUp={(e) => { delete e.currentTarget.dataset.start }}
      onDoubleClick={() => pane.set(pane.def)} onKeyDown={key} />
  )
}
