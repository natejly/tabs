import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from '../docs/pdfjsLib'
import { PageCanvas } from './SlidePdf'

/** A PDF point is 1/72 in; a CSS pixel 1/96 in. docx-preview lays a page out in CSS pixels, so 100% means the same px width in both views. */
export const PT_TO_PX = 96 / 72

/**
 * The pages of the server's PDF as a quiet vertical stack: each page at its own paper size (read from the PDF), white with a shadow, with the same
 * gap and desk padding as the docx-preview layer so the two views line up. Every page has a placeholder of its exact size from the start (the layout
 * is known before anything is drawn, so nothing jumps); only the pages near the scroll window get a canvas, drawn at the device pixel ratio.
 * `scroll` is the element that scrolls. `onSize` reports the widest page at 100% (CSS px); `onPainted` fires when page 1 is on screen.
 */
export function DocxPages({ doc, scale, scroll, onSize, onPainted }: { doc: PDFDocumentProxy; scale: number; scroll: React.RefObject<HTMLElement>; onSize(w: number): void; onPainted(): void }) {
  const [sizes, setSizes] = useState<{ w: number; h: number }[] | null>(null)
  const [win, setWin] = useState<[number, number]>([0, 2])
  const layer = useRef<HTMLDivElement>(null)
  const size = useRef(onSize); size.current = onSize

  useEffect(() => {
    let dead = false
    setSizes(null)
    void (async () => {
      const out: { w: number; h: number }[] = []
      for (let i = 1; i <= doc.numPages; i += 24) {
        const batch = await Promise.all(Array.from({ length: Math.min(24, doc.numPages - i + 1) }, (_, k) => doc.getPage(i + k).then((p) => { const v = p.getViewport({ scale: 1 }); return { w: v.width * PT_TO_PX, h: v.height * PT_TO_PX } })))
        if (dead) return
        out.push(...batch)
      }
      setSizes(out)
      size.current(Math.max(...out.map((s) => s.w)))
    })().catch(() => {})
    return () => { dead = true }
  }, [doc])

  // Pages within one screen of the scroll window are drawn; the rest are empty placeholders (a long document never holds hundreds of canvases).
  useEffect(() => {
    const box = scroll.current, el = layer.current
    if (!box || !el || !sizes) return
    let raf = 0
    const measure = () => {
      raf = 0
      const top = box.getBoundingClientRect().top, h = box.clientHeight
      let lo = -1, hi = -1
      const pages = el.children
      for (let i = 0; i < pages.length; i++) {
        const r = pages[i]!.getBoundingClientRect()
        if (r.bottom > top - h && r.top < top + h * 2) { if (lo < 0) lo = i; hi = i }
        else if (hi >= 0) break
      }
      if (lo < 0) return
      setWin((w) => (w[0] === lo && w[1] === hi ? w : [lo, hi]))
    }
    const queue = () => { if (!raf) raf = requestAnimationFrame(measure) }
    measure()
    box.addEventListener('scroll', queue, { passive: true })
    const ro = new ResizeObserver(queue)
    ro.observe(box)
    return () => { box.removeEventListener('scroll', queue); ro.disconnect(); if (raf) cancelAnimationFrame(raf) }
  }, [scroll, sizes, scale])

  return (
    <div ref={layer} className="docx-pdf-stack">
      {sizes?.map((s, i) => {
        const w = Math.round(s.w * scale), h = Math.round(s.h * scale)
        return (
          <div key={i} className="docx-pdf-page" data-page={i + 1} style={{ width: w, height: h }}>
            {i >= win[0] && i <= win[1] && <PageCanvas doc={doc} n={i + 1} w={w} h={h} className="docx-pdf-canvas" onPainted={i === 0 ? onPainted : undefined} />}
          </div>
        )
      })}
    </div>
  )
}
