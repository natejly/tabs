import { useEffect, useRef, useState } from 'react'
import { Button } from '../ui'
import { Icon } from './icons'
import { fitView, KEY_STEP, panBy, zoomAt, type View } from '../lib/panZoom'
import { t } from '../../../shared/i18n'

const STEP = 1.25

/** A picture that starts fitted: drag or scroll to move, pinch or Ctrl+wheel to zoom at the pointer, double-click for twice fit and back. */
export function PanZoom({ url, w, h, alt }: { url: string; w: number; h: number; alt: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View | null>(null)
  const fitted = useRef(true) // still at fit, so a resized window fits again
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const img = { w, h }
  const size = () => ({ w: box.current!.clientWidth, h: box.current!.clientHeight })
  const fit = () => { if (!box.current) return; fitted.current = true; setView(fitView(img, size())) }
  const move = (f: (v: View) => View) => { fitted.current = false; setView((v) => (v ? f(v) : v)) }
  const zoom = (factor: number, x?: number, y?: number) => { const b = size(); move((v) => zoomAt(v, factor, x ?? b.w / 2, y ?? b.h / 2, img, b)) }
  const pan = (dx: number, dy: number) => { const b = size(); move((v) => panBy(v, dx, dy, img, b)) }
  const at = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => { if (fitted.current) fit() })
    ro.observe(el)
    const wheel = (e: WheelEvent) => { // not passive: Ctrl+wheel must not zoom the app
      e.preventDefault()
      const p = at(e)
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-Math.max(-25, Math.min(25, e.deltaY)) * 0.01), p.x, p.y)
      else pan(-e.deltaX, -e.deltaY)
    }
    const keys = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const arrows: Record<string, [number, number]> = { ArrowLeft: [KEY_STEP, 0], ArrowRight: [-KEY_STEP, 0], ArrowUp: [0, KEY_STEP], ArrowDown: [0, -KEY_STEP] }
      if (e.key === '+' || e.key === '=') zoom(STEP)
      else if (e.key === '-') zoom(1 / STEP)
      else if (e.key === '0') fit()
      else if (arrows[e.key]) pan(...arrows[e.key]!)
      else return
      e.preventDefault()
    }
    el.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', keys)
    const focus = requestAnimationFrame(() => el.focus()) // after the dialog has placed its own focus
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); window.removeEventListener('keydown', keys); cancelAnimationFrame(focus) }
  }, [url])

  const up = (id: number) => fingers.current.delete(id)
  return (
    <div className="panzoom" ref={box} tabIndex={0} role="group" aria-label={alt}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest('.panzoom-pill')) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        fingers.current.set(e.pointerId, at(e))
      }}
      onPointerMove={(e) => {
        const was = fingers.current.get(e.pointerId)
        if (!was) return
        const now = at(e), other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1]
        fingers.current.set(e.pointerId, now)
        if (!other) return pan(now.x - was.x, now.y - was.y)
        const before = Math.hypot(was.x - other.x, was.y - other.y)
        if (before) zoom(Math.hypot(now.x - other.x, now.y - other.y) / before, (now.x + other.x) / 2, (now.y + other.y) / 2)
      }}
      onPointerUp={(e) => up(e.pointerId)} onPointerCancel={(e) => up(e.pointerId)}
      onDoubleClick={(e) => {
        if ((e.target as Element).closest('.panzoom-pill')) return
        const p = at(e)
        if (fitted.current) zoom(2, p.x, p.y)
        else fit()
      }}>
      <img src={url} alt={alt} draggable={false} width={view ? w * view.s : undefined} height={view ? h * view.s : undefined}
        style={view ? { transform: `translate(${view.x}px, ${view.y}px)` } : { visibility: 'hidden' }} />
      <div className="panzoom-pill">
        <Button type="button" aria-label={t('Zoom out')} tip="Zoom out" onClick={() => zoom(1 / STEP)} variant="ghost" size="sm" className="icon"><Icon name="minus" size={13} /></Button>
        <span className="panzoom-pct tnum" role="status">{view ? Math.round(view.s * 100) : 100}%</span>
        <Button type="button" aria-label={t('Zoom in')} tip="Zoom in" onClick={() => zoom(STEP)} variant="ghost" size="sm" className="icon"><Icon name="plus" size={13} /></Button>
        <Button type="button" onClick={fit} variant="ghost" size="sm">{t('Fit')}</Button>
      </div>
    </div>
  )
}
