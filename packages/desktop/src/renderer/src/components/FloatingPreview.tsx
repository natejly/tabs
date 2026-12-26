import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { useApp } from '../context'
import { Button } from '../ui'
import { botStyleOf } from '../lib/botColor'
import { clampFloat, defaultFloat, resizeFloat, type Area, type FBox, type FEdges } from '../lib/floatGeometry'
import { dockFloat, floatTab, setFloatBox, setFloatHost, unfloat, useFloat } from '../lib/floatPreview'
import { tabTitle } from '../lib/tabKinds'
import type { StageItem } from '../lib/stage'
import { useCloseItem } from './useCloseItem'
import { t } from '../../../shared/i18n'
import './floatpreview.css'

const GRIPS: { at: string; edges: FEdges }[] = [
  { at: 'n', edges: { t: true } }, { at: 's', edges: { b: true } }, { at: 'w', edges: { l: true } }, { at: 'e', edges: { r: true } },
  { at: 'nw', edges: { t: true, l: true } }, { at: 'ne', edges: { t: true, r: true } }, { at: 'sw', edges: { b: true, l: true } }, { at: 'se', edges: { b: true, r: true } },
]

/** The visible composer's height inside `area` (the floating preview stays above it); 0 when there is none. */
function composerReserve(area: HTMLElement): number {
  const a = area.getBoundingClientRect()
  for (const c of area.querySelectorAll<HTMLElement>('.composer-wrap')) {
    const r = c.getBoundingClientRect()
    if (r.width <= 0) continue
    const top = Math.min(...[r, ...[...c.children].map((k) => k.getBoundingClientRect())].filter((x) => x.height > 0).map((x) => x.top)) // the docked wrap has no height: the box hangs above it
    if (Number.isFinite(top)) return Math.max(0, Math.round(a.bottom - top))
  }
  return 0
}

/** A toolbar button that floats this tab over the chat. */
export function FloatButton({ id }: { id: string }) {
  return <Button variant="ghost" icon="popout" className="fp-float-btn" aria-label={t('Float over chat')} tip="Float over chat" onClick={() => floatTab(id)} />
}

/**
 * One browser tab as a mini player over the chat (T3's floating preview): drag it by the header, resize from any edge, Dock puts it back in the Stage, Close closes the tab.
 * The tab's own view is drawn into `.fp-body` by the Stage (its Item portals into the host this registers); the frame only owns the box.
 */
export function FloatingPreview({ item }: { item: StageItem }) {
  const { agents } = useApp()
  const bot = agents.find((a) => a.id === item.botId)
  const close = useCloseItem()
  const { box: saved } = useFloat()
  const root = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState<(Area & { reserve: number }) | null>(null)
  const [live, setLive] = useState<FBox | null>(null) // while dragging or resizing
  useLayoutEffect(() => {
    const p = root.current?.offsetParent as HTMLElement | null
    if (!p) return
    const read = () => setArea((o) => { const n = { w: p.clientWidth, h: p.clientHeight, reserve: composerReserve(p) }; return o && o.w === n.w && o.h === n.h && o.reserve === n.reserve ? o : n })
    const ro = new ResizeObserver(read); ro.observe(p)
    for (const c of p.querySelectorAll('.composer-wrap, .composer-wrap > *')) ro.observe(c) // it grows as you type
    read()
    return () => ro.disconnect()
  }, [])
  const ref = useCallback((el: HTMLDivElement | null) => setFloatHost(el), [])
  useEffect(() => () => setFloatHost(null), [])
  const box = area ? clampFloat(live ?? saved ?? defaultFloat(area, area.reserve), area, area.reserve) : null
  const B = useRef(box); B.current = box
  const A = useRef(area); A.current = area
  const grab = (edges: FEdges | null) => (e: PointerEvent<HTMLElement>) => {
    const b0 = B.current, ar = A.current
    if (e.button !== 0 || !b0 || !ar || (e.target as Element).closest('button')) return
    e.preventDefault(); const el = e.currentTarget; el.setPointerCapture(e.pointerId)
    const x = e.clientX, y = e.clientY
    let last = b0
    const move = (m: globalThis.PointerEvent) => {
      const dx = m.clientX - x, dy = m.clientY - y
      last = edges ? resizeFloat(b0, edges, dx, dy, ar, ar.reserve) : clampFloat({ ...b0, x: b0.x + dx, y: b0.y + dy }, ar, ar.reserve)
      setLive(last)
    }
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); setFloatBox(last); setLive(null) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  return (
    <div ref={root} className="fp bot-scope" data-testid="floating-preview" role="group" aria-label={`Floating preview: ${tabTitle(item)}`} style={{ ...botStyleOf(bot), ...(box ? { left: box.x, top: box.y, width: box.w, height: box.h } : { visibility: 'hidden' }) }}>
      <div className="fp-head" data-testid="floating-preview-drag" onPointerDown={grab(null)} onDoubleClick={() => dockFloat()}>
        <span className="fp-title truncate">{tabTitle(item)}</span>
        <Button variant="ghost" size="sm" icon="panel" className="icon" data-testid="floating-preview-dock" aria-label={t('Dock back to the Stage')} tip="Dock back to the Stage" onClick={() => dockFloat()} />
        <Button variant="ghost" size="sm" icon="x" className="icon" data-testid="floating-preview-close" aria-label={t('Close tab')} tip="Close tab" onClick={() => { unfloat(); close(item.id) }} />
      </div>
      <div ref={ref} className="fp-body" />
      {GRIPS.map((g) => <div key={g.at} className={`fp-grip fp-${g.at}`} aria-hidden="true" onPointerDown={grab(g.edges)} />)}
    </div>
  )
}
