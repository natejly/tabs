import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from '../docs/pdfjsLib'
import { PageCanvas } from './SlidePdf'
import { t } from '../../../../shared/i18n'

const BASE_W = 720, GAP = 16

/** One printed page, drawn only once it has come near the viewport (a 60-page sheet must not render 60 canvases). */
function Page({ doc, n, w, h, root }: { doc: PDFDocumentProxy; n: number; w: number; h: number; root: React.RefObject<HTMLElement> }) {
  const box = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el || seen) return
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) setSeen(true) }, { root: root.current, rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [seen, root])
  return (
    <div ref={box} className="xl-page" data-page={n} style={{ width: w, height: h }} role="img" aria-label={`Page ${n}`}>
      <PageCanvas doc={doc} n={n} w={w} h={h} paused={!seen} />
    </div>
  )
}

/** The LibreOffice rendering of the workbook, page after page (charts, images and print layout included). White paper in both themes. */
export function SheetPrinted({ doc, aspect, zoom, onPage, boxRef }: { doc: PDFDocumentProxy; aspect: number; zoom: number; onPage(n: number): void; boxRef: React.RefObject<HTMLDivElement> }) {
  const w = Math.round(BASE_W * zoom), h = Math.round(w / aspect)
  const count = doc.numPages
  const raf = useRef(0)
  const report = () => {
    const el = boxRef.current
    if (!el) return
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => onPage(Math.max(1, Math.min(count, Math.floor((el.scrollTop + el.clientHeight * 0.3 - GAP) / (h + GAP)) + 1))))
  }
  useEffect(report, [w, h, count]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={boxRef} className="xl-printed" data-pages={count} onScroll={report} tabIndex={0} aria-label={t('Printed pages')}>
      <div className="xl-printed-in" style={{ width: w }}>
        {Array.from({ length: count }, (_, i) => <Page key={i} doc={doc} n={i + 1} w={w} h={h} root={boxRef} />)}
      </div>
    </div>
  )
}
