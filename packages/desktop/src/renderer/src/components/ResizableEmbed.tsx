import { useRef, useState, type ReactNode } from 'react'
import { clampEmbedSize, clearEmbedSize, defaultEmbedHeight, dragSize, loadEmbedSize, saveEmbedSize, type EmbedSize } from '../lib/embedSize'
import { t } from '../../../shared/i18n'

const vh = () => (typeof window === 'undefined' ? undefined : window.innerHeight)

/** Wraps an iframe: rounded/clipped, with a bottom-right grip to resize (pointer events, so mouse, trackpad and touch). Size persists per `id` (none = resize only, nothing stored); double-click resets. */
export function ResizableEmbed({ id, className = '', autoHeight, children }: { id?: string; className?: string; autoHeight?: number; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const [stored, setStored] = useState(() => (id ? loadEmbedSize(id) : null))
  const [live, setLive] = useState<EmbedSize | null>(null)
  const size = live ?? stored
  const h = size?.h !== undefined ? clampEmbedSize(size, vh()).h : autoHeight ?? defaultEmbedHeight(vh()) // a height saved in a taller window must fit this one
  // The card shrink-wraps to a narrowed embed (styles.css), so its width is no container; measure the card's own parent.
  const containerW = () => root.current?.parentElement?.parentElement?.clientWidth
  const commit = (s: EmbedSize) => { setLive(null); setStored(s); if (id) saveEmbedSize(id, s) }
  const start = useRef<{ x: number; y: number; h: number; w: number } | null>(null) // ref: survives the re-render the drag itself causes
  return (
    <div ref={root} className={`resizable-embed ${live ? 'dragging' : ''} ${className}`} data-sized={size?.w !== undefined || undefined} style={{ width: size?.w }}>
      <div className="resizable-embed-body" style={{ height: h }}>{children}</div>
      <div
        className="embed-resize" role="separator" aria-orientation="horizontal" aria-label={t('Resize canvas')} tabIndex={0} title={t('Drag to resize, double-click to reset')}
        onPointerDown={(e) => {
          e.preventDefault(); e.stopPropagation()
          e.currentTarget.setPointerCapture(e.pointerId)
          start.current = { x: e.clientX, y: e.clientY, h, w: root.current?.offsetWidth ?? 0 }
        }}
        onPointerMove={(e) => { if (start.current) setLive(dragSize(start.current, e.clientX - start.current.x, e.clientY - start.current.y, vh(), containerW())) }}
        onPointerUp={(e) => { e.currentTarget.releasePointerCapture(e.pointerId); start.current = null; if (live) commit(live) }} // a plain click (no move) stores nothing
        onPointerCancel={() => { start.current = null; setLive(null) }}
        onClick={(e) => e.stopPropagation()} // hosts (e.g. the md editor) treat clicks/double-clicks as 'edit here'
        onDoubleClick={(e) => { e.stopPropagation(); if (id) clearEmbedSize(id); setStored(null); setLive(null) }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
          e.preventDefault()
          commit(clampEmbedSize({ ...size, h: h + (e.key === 'ArrowUp' ? -40 : 40) }, vh(), containerW()))
        }}
      />
    </div>
  )
}
