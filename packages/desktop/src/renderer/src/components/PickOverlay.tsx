import { useEffect, useRef, useState } from 'react'
import type { PickedElement } from '../../../shared/pickElement'

/**
 * "Point at" on an owner Browser tab: a transparent layer over the page that catches the owner's pointer, so the page never receives the picking click (no page handler, no navigation,
 * no button press) and gets no node, style or listener. Hover and click go to main (main/web.ts `webPick`), which reads the element under the point in an isolated world and bounds it.
 * Only a trusted (real) pointer event counts, and a Bot's relay input never passes this layer. Esc, the toolbar button, navigation or switching tab cancel (WebTab unmounts it).
 */
export function PickOverlay({ guestId, onPick, onCancel }: { guestId: number; onPick(e: PickedElement): void; onCancel(): void }) {
  const box = useRef<HTMLDivElement>(null)
  const at = useRef<{ x: number; y: number } | null>(null)
  const busy = useRef(false)
  const dead = useRef(false)
  const [hit, setHit] = useState<{ tag: string; x: number; y: number; w: number; h: number } | null>(null)
  const look = () => {
    const p = at.current
    if (!p || busy.current || dead.current) return
    busy.current = true
    void window.desktop.web?.pick(guestId, p.x, p.y, false).then((r) => {
      busy.current = false
      if (dead.current) return
      if (r.ok && r.hover) { const z = r.zoom, b = r.hover.box; setHit({ tag: r.hover.tag, x: b.x * z, y: b.y * z, w: b.w * z, h: b.h * z }) } else setHit(null)
      const q = at.current; if (q && (q.x !== p.x || q.y !== p.y)) look()
    }, () => { busy.current = false })
  }
  const rel = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  useEffect(() => {
    dead.current = false
    box.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && e.isTrusted) { e.preventDefault(); e.stopPropagation(); onCancel() } }
    document.addEventListener('keydown', key, true)
    return () => { dead.current = true; document.removeEventListener('keydown', key, true) }
  }, [onCancel])
  return (
    <div ref={box} className="pick-layer" tabIndex={-1} role="application" aria-label="Pick an element on the page. Press Escape to cancel."
      onPointerMove={(e) => { if (document.activeElement !== box.current) box.current?.focus(); at.current = rel(e); look() }} onPointerLeave={() => { at.current = null; setHit(null) }}
      onWheel={(e) => { const p = rel(e); window.desktop.web?.pickWheel(guestId, p.x, p.y, e.deltaX, e.deltaY); setTimeout(look, 120) }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (!e.isTrusted) return
        const p = rel(e)
        void window.desktop.web?.pick(guestId, p.x, p.y, true).then((r) => { if (!dead.current && r.ok && r.element) onPick(r.element) })
      }}>
      {hit && <div className={`pick-hit${hit.y < 18 || /^(body|html)$/i.test(hit.tag) ? ' low' : ''}`} style={{ left: hit.x, top: hit.y, width: hit.w, height: hit.h }}><span className="pick-tag">{/^(body|html)$/i.test(hit.tag) ? 'whole page' : hit.tag}</span></div>}
    </div>
  )
}
