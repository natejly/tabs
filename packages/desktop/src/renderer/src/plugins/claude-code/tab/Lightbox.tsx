import { useState } from 'react'
import { ImageViewer } from '../../../components/ImageViewer'
import { Button } from '../../../ui'
import { useFilesHere } from '../useCodeMachines'
import { ImageAnnotator } from '../../../components/ImageAnnotator'
import { emit } from '../../../lib/bus'
import { useImage } from './ToolThumbs'
import { t } from '../../../../../shared/i18n'

export interface LbItem { kind: 'tool' | 'att' | 'media'; id: string; name: string; path?: string }

/** Every picture thumbnail in the lane, in order, and the index of the one clicked (null when the click was elsewhere). */
export function collectImages(lane: HTMLElement, target: EventTarget | null): { items: LbItem[]; index: number; opener: HTMLElement } | null {
  const hit = (target as HTMLElement | null)?.closest?.<HTMLElement>('[data-lb]')
  if (!hit || !lane.contains(hit)) return null
  const els = [...lane.querySelectorAll<HTMLElement>('[data-lb]')]
  const items = els.map((e) => ({ kind: e.dataset.lb as LbItem['kind'], id: e.dataset.lbId!, name: e.dataset.lbName ?? '', ...(e.dataset.lbPath ? { path: e.dataset.lbPath } : {}) }))
  return { items, index: els.indexOf(hit), opener: hit }
}

/** The picture full size over the transcript (the shared viewer): Esc or a click outside closes, the arrow keys move through the pictures of the lane; it zooms, saves, copies, draws and adds to the composer. */
export function Lightbox({ sessionId, agentId, items, index, onIndex, onClose, opener }: { sessionId: string; /** The Bot whose composer receives a marked copy; without it there is no Draw button. */ agentId?: string; items: LbItem[]; index: number; onIndex(i: number): void; onClose(): void; opener?: HTMLElement }) {
  const it = items[index]!
  const src = useImage(sessionId, it.id, it.kind)
  const [drawing, setDrawing] = useState(false)
  const desk = typeof window !== 'undefined' ? window.desktop : undefined
  const filesHere = useFilesHere()
  const abs = !!it.path && it.path.startsWith('/')
  return <>
    <ImageViewer src={src} name={it.name} path={it.path} count={items.length} index={index} onIndex={onIndex} onClose={onClose} opener={opener} label={t('picture')} paused={drawing}
      onAdd={(file) => { emit('code-add-files', { sessionId, files: [file] }); onClose() }}
      extra={<>
        {abs && filesHere && typeof desk?.revealPath === 'function' && <Button size="sm" variant="ghost" icon="folder" onClick={() => void desk.revealPath(it.path!).catch(() => {})}>{t('Show in Finder')}</Button>}
        {agentId && src && <Button size="sm" variant="ghost" icon="edit" onClick={() => setDrawing(true)}>{t('Draw')}</Button>}
      </>} />
    {drawing && agentId && src && <ImageAnnotator src={src} mediaType="image/png" onCancel={() => setDrawing(false)} onDone={(image) => { emit('composer-add-image', { agentId, image }); emit('focus-composer', { at: Date.now() }); onClose() }} />}
  </>
}
