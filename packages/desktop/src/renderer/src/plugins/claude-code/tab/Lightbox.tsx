import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../../ui'
import { useFilesHere } from '../useCodeMachines'
import { ImageAnnotator } from '../../../components/ImageAnnotator'
import { emit } from '../../../lib/bus'
import { useImage } from './ToolThumbs'

export interface LbItem { kind: 'tool' | 'att' | 'media'; id: string; name: string; path?: string }

/** Every picture thumbnail in the lane, in order, and the index of the one clicked (null when the click was elsewhere). */
export function collectImages(lane: HTMLElement, target: EventTarget | null): { items: LbItem[]; index: number; opener: HTMLElement } | null {
  const hit = (target as HTMLElement | null)?.closest?.<HTMLElement>('[data-lb]')
  if (!hit || !lane.contains(hit)) return null
  const els = [...lane.querySelectorAll<HTMLElement>('[data-lb]')]
  const items = els.map((e) => ({ kind: e.dataset.lb as LbItem['kind'], id: e.dataset.lbId!, name: e.dataset.lbName ?? '', ...(e.dataset.lbPath ? { path: e.dataset.lbPath } : {}) }))
  return { items, index: els.indexOf(hit), opener: hit }
}

/** The picture full size over the transcript: Esc or a click outside closes, the arrow keys move through the pictures of the lane. */
export function Lightbox({ sessionId, agentId, items, index, onIndex, onClose, opener }: { sessionId: string; /** The Bot whose composer receives a marked copy; without it there is no Draw button. */ agentId?: string; items: LbItem[]; index: number; onIndex(i: number): void; onClose(): void; opener?: HTMLElement }) {
  const it = items[index]!
  const src = useImage(sessionId, it.id, it.kind)
  const box = useRef<HTMLDivElement>(null)
  const [drawing, setDrawing] = useState(false)
  const desk = typeof window !== 'undefined' ? window.desktop : undefined
  const filesHere = useFilesHere()
  const abs = !!it.path && it.path.startsWith('/')
  useEffect(() => {
    box.current?.focus()
    return () => opener?.focus?.()
  }, [opener])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (drawing) return // the annotator owns the keys
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
      else if (e.key === 'ArrowRight' && index < items.length - 1) onIndex(index + 1)
      else return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [index, items.length, onClose, onIndex, drawing])
  return createPortal(
    <div className="ui-scrim cc-lb" role="dialog" aria-modal="true" aria-label={`Preview ${it.name}`} data-testid="cc-lightbox" ref={box} tabIndex={-1} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="cc-lb-bar">
        <span className="cc-lb-name truncate" title={it.path ?? it.name}>{it.name}{items.length > 1 ? ` (${index + 1} of ${items.length})` : ''}</span>
        {abs && filesHere && typeof desk?.revealPath === 'function' && <Button size="sm" variant="ghost" icon="folder" onClick={() => void desk.revealPath(it.path!).catch(() => {})}>Show in Finder</Button>}
        {agentId && src && <Button size="sm" variant="ghost" icon="edit" onClick={() => setDrawing(true)}>Draw</Button>}
        {it.path && <Button size="sm" variant="ghost" icon="copy" onClick={() => void navigator.clipboard?.writeText(it.path!).catch(() => {})}>Copy path</Button>}
        <Button size="sm" variant="ghost" icon="x" aria-label="Close preview" onClick={onClose} />
      </div>
      {index > 0 && <Button variant="ghost" icon="chevronLeft" className="cc-lb-nav prev" aria-label="Previous picture" onClick={() => onIndex(index - 1)} />}
      {src ? <img className="cc-lb-img" src={src} alt={it.name} data-testid="cc-lightbox-img" /> : <span className="hint">Loading…</span>}
      {index < items.length - 1 && <Button variant="ghost" icon="chevron" className="cc-lb-nav next" aria-label="Next picture" onClick={() => onIndex(index + 1)} />}
      {drawing && agentId && src && <ImageAnnotator src={src} mediaType="image/png" onCancel={() => setDrawing(false)} onDone={(image) => { emit('composer-add-image', { agentId, image }); emit('focus-composer', { at: Date.now() }); onClose() }} />}
    </div>,
    document.body,
  )
}
