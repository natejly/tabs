// One scroll area for a command and its output, with a handle to resize it, as T3 Code's output panel has. See THIRD_PARTY_NOTICES.md.
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../../../../../shared/i18n'
import { OUT_MIN, outClamp, outKey, outMax } from './outputSize'
import { Resized } from './resizedCtx'
import './outputBox.css'

const SLACK = 8 // this close to the foot still counts as following it

/** `live`: the output so far of a command still running; the box follows it until the reader scrolls up. */
export function OutputBox({ children, live }: { children: ReactNode; live?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | null>(null) // null = the stylesheet's own
  const [size, setSize] = useState({ now: 0, max: OUT_MIN, over: false })
  const last = useRef(size)
  const foot = useRef(true)
  const drag = useRef<{ id: number; offset: number } | null>(null)
  const resized = useContext(Resized)
  const resize = (h: number | null) => { if (h !== height && h !== size.now) resized?.(); setHeight(h) }
  const measure = () => {
    const el = box.current
    if (!el?.offsetHeight) return // folded away: keep what it was
    const now = el.offsetHeight, max = outMax(window.innerHeight, el.scrollHeight), over = el.scrollHeight > el.clientHeight + 1
    if (last.current.now === now && last.current.max === max && last.current.over === over) return // measured after every render: setting the same again would never settle
    setSize(last.current = { now, max, over })
  }
  useLayoutEffect(() => { if (live && foot.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [live])
  useLayoutEffect(measure) // a new height or more output, before paint
  useLayoutEffect(() => { // the lane or the window changed
    const ro = new ResizeObserver(measure)
    if (box.current) ro.observe(box.current)
    window.addEventListener('resize', measure)
    return () => { ro.disconnect(); window.removeEventListener('resize', measure) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="tl-outbox">
      <div className="tl-outscroll" ref={box} tabIndex={0} role="group" aria-label={t('Command output')} style={height === null ? undefined : { maxHeight: `min(${height}px, 60vh)` }}
        onScroll={(e) => { const el = e.currentTarget; foot.current = el.scrollHeight - el.scrollTop - el.clientHeight <= SLACK }}>{children}</div>
      {(size.over || height !== null) && <div className="tl-outgrip" role="separator" aria-orientation="horizontal" aria-label={t('Resize command output')} aria-valuemin={OUT_MIN} aria-valuemax={Math.max(size.now, size.max)} aria-valuenow={size.now} tabIndex={0}
        onPointerDown={(e) => { if (e.button !== 0 || !box.current) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { id: e.pointerId, offset: e.clientY - box.current.offsetHeight } }}
        onPointerMove={(e) => { if (drag.current?.id === e.pointerId) resize(outClamp(e.clientY - drag.current.offset, size.max)) }}
        onLostPointerCapture={() => { drag.current = null }}
        onDoubleClick={() => resize(null)}
        onKeyDown={(e) => { if (e.metaKey || e.ctrlKey || e.altKey) return; const h = outKey(e.key, size.now, size.max); if (h === undefined) return; e.preventDefault(); e.stopPropagation(); resize(h) }} />}
    </div>
  )
}
