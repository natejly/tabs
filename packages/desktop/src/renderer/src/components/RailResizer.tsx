import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { useGlass } from '../lib/glass'
import { railHidden, railSheet, setRailHidden, useRailHidden } from '../lib/railHidden'
import { applyRailWidth, clampRail, currentRailWidth, dragRail, loadRailWidth, railMax, railMin, saveRailWidth } from '../lib/railWidth'
import { t } from '../../../shared/i18n'
import './rail-resize.css'

/** The sidebar's drag handle (rendered inside .rail). Drag to resize; drag past the minimum to hide; double-click or Home resets; arrows step 16 px (Shift 64). */
export function RailResizer() {
  const glass = useGlass()
  const rail = useRef<HTMLDivElement>(null)
  useEffect(() => { applyRailWidth(loadRailWidth(glass)) }, [glass]) // each mode keeps its own width
  const live = () => currentRailWidth() ?? rail.current?.parentElement?.getBoundingClientRect().width ?? railMin(glass)
  const set = (w: number | null) => { applyRailWidth(w); saveRailWidth(glass, w) }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.dataset.start = `${e.clientX}:${live()}`
    document.documentElement.setAttribute('data-rail-dragging', '')
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const s = e.currentTarget.dataset.start
    if (!s || e.buttons !== 1) return
    const [x0, w0] = s.split(':').map(Number) as [number, number]
    const r = dragRail(w0, e.clientX - x0, glass)
    if (r.hide) { end(e); setRailHidden(true, true); return }
    set(r.width)
  }
  const end = (e: PointerEvent<HTMLDivElement>) => { delete e.currentTarget.dataset.start; document.documentElement.removeAttribute('data-rail-dragging') }
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowRight') set(clampRail(live() + step, glass))
    else if (e.key === 'ArrowLeft') set(clampRail(live() - step, glass))
    else if (e.key === 'Home') set(null)
    else if (e.key === 'End') set(railMax(glass))
    else return
    e.preventDefault()
  }
  return (
    <div ref={rail} className="rail-resizer" role="separator" aria-orientation="vertical" aria-label={t('Resize sidebar')} tabIndex={0}
      aria-valuenow={Math.round(live())} aria-valuemin={railMin(glass)} aria-valuemax={railMax(glass)}
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onDoubleClick={() => set(null)} onKeyDown={key} />
  )
}

/** A thin handle at the window's left edge while the sidebar is hidden: click or drag right to bring it back. */
export function RailEdge() {
  const hidden = useRailHidden()
  const x0 = useRef<number | null>(null)
  if (!hidden) return null
  return (
    <div className="rail-edge" role="button" tabIndex={-1} aria-label={t('Show sidebar')} title={t('Show sidebar')}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); x0.current = e.clientX }}
      onPointerMove={(e) => { if (x0.current !== null && e.buttons === 1 && e.clientX - x0.current > 24) { x0.current = null; setRailHidden(false, true) } }}
      onPointerUp={() => { if (x0.current !== null && railHidden()) setRailHidden(false, true); x0.current = null }} />
  )
}

/** Under 720 px the sidebar is a sheet over the chat: it starts closed, closes on a pick, and this scrim closes it on an outside click. */
export const NARROW_PX = 720
export function RailSheet() {
  const hidden = useRailHidden()
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(`(max-width: ${NARROW_PX - 1}px)`)
    const on = () => railSheet(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => { mq.removeEventListener('change', on); document.documentElement.removeAttribute('data-rail-sheet') }
  }, [])
  return hidden ? null : <div className="rail-scrim" aria-hidden="true" onClick={() => setRailHidden(true, true)} />
}
