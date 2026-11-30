import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'

type Off = { x: number; y: number }
const THRESHOLD = 4 // px of travel before a press becomes a drag (below it the press stays a click)
const load = (key: string): Off => { try { const o = JSON.parse(localStorage.getItem(key) ?? ''); if (Number.isFinite(o.x) && Number.isFinite(o.y)) return o } catch { /* unset or private mode */ } return { x: 0, y: 0 } }

/** Drag an absolutely placed element around its offsetParent (the Stage). `off` is the shift from its CSS slot: apply it as `translate: ${off.x}px ${off.y}px`. Kept inside the parent (also after a resize) and remembered in localStorage under `key`. Put `bind` on the grab handle; `moved` is true from a drag until just after its click would fire, so an onClick can ignore it. */
export function useDrag(key: string, el: RefObject<HTMLElement | null>) {
  const [off, setOff] = useState(() => load(key))
  const o = useRef(off); o.current = off
  const moved = useRef(false)
  const g = useRef<{ x: number; y: number; from: Off; lo: Off; hi: Off } | null>(null)
  /** The offsets that keep the element inside its parent. */
  const range = () => {
    const e = el.current, p = e?.offsetParent
    if (!e || !p) return null
    const R = e.getBoundingClientRect(), C = p.getBoundingClientRect()
    if (!R.width) return null
    const lo = { x: o.current.x + C.left - R.left, y: o.current.y + C.top - R.top }
    return { lo, hi: { x: Math.max(lo.x, o.current.x + C.right - R.right), y: Math.max(lo.y, o.current.y + C.bottom - R.bottom) } }
  }
  const fit = (v: Off, r: { lo: Off; hi: Off }): Off => ({ x: Math.min(Math.max(v.x, r.lo.x), r.hi.x), y: Math.min(Math.max(v.y, r.lo.y), r.hi.y) })
  useEffect(() => {
    const again = () => { const r = range(); if (!r) return; const n = fit(o.current, r); if (n.x !== o.current.x || n.y !== o.current.y) { setOff(n); try { localStorage.setItem(key, JSON.stringify(n)) } catch { /* ignore */ } } }
    const p = el.current?.offsetParent, ro = p && new ResizeObserver(again)
    if (p && ro) ro.observe(p)
    again()
    return () => ro?.disconnect()
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const bind = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return
      const r = range(); if (!r) return
      moved.current = false
      g.current = { x: e.clientX, y: e.clientY, from: o.current, ...r }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const s = g.current; if (!s) return
      const dx = e.clientX - s.x, dy = e.clientY - s.y
      if (!moved.current && Math.hypot(dx, dy) < THRESHOLD) return
      moved.current = true
      setOff(fit({ x: s.from.x + dx, y: s.from.y + dy }, s))
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      if (!g.current) return
      g.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
      if (moved.current) { try { localStorage.setItem(key, JSON.stringify(o.current)) } catch { /* ignore */ } setTimeout(() => { moved.current = false }, 0) }
    },
  }
  return { off, moved, bind: { ...bind, onPointerCancel: bind.onPointerUp } }
}
