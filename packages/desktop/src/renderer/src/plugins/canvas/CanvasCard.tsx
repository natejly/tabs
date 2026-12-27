import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { usePointAsk } from '../docs/CanvasPoint'
import { requestPointMode } from '../../lib/canvasPins'
import { backgroundClick } from '../../lib/openClick'
import { canvasUrl } from '../../lib/canvasUrl'
import { ZOOM_FIT, zoomIn, zoomOut, zoomPct, zoomStyle } from '../../lib/canvasZoom'
import { useAppOptional } from '../../context'
import { parseCanvasMsg, useCanvasHost } from '../../lib/canvasState'
import { AUTO_MIN_H, autoCanvasHeight, recallHeight, rememberHeight } from '../../lib/embedSize'
import { Icon } from '../../components/icons'
import { toggleFullscreen } from '../../lib/fullscreen'
import { PopOutButton } from '../../components/PopOutButton'
import { ResizableEmbed } from '../../components/ResizableEmbed'
import { Button } from '../../ui'
import { t } from '../../../../shared/i18n'
import { CanvasError } from './CanvasError'

/** Under this the popover would cover the whole card: Point opens the tab instead. */
const POINT_MIN_H = 240

function CanvasFrame({ frame, id, title, version, zoom, onHeight, onError }: { frame: RefObject<HTMLIFrameElement>; id: string; title: string; version: number; zoom: number; onHeight(h: number): void; onError(e: string): void }) {
  const { error } = useCanvasHost(frame, id, true, true) // in place: no page padding
  useEffect(() => onError(error), [error, onError])
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = parseCanvasMsg(e.data)
      if (m?.t === 'canvas-height') onHeight(m.h)
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [frame, onHeight])
  return <iframe ref={frame} title={title} loading="lazy" sandbox="allow-scripts allow-downloads" style={zoom === ZOOM_FIT ? undefined : zoomStyle(zoom)} src={canvasUrl(id, version)} />
}

const SETTLE_MS = 1500

function CanvasBody({ frame, layer, id, title, version, zoom }: { frame: RefObject<HTMLIFrameElement>; layer: ReactNode; id: string; title: string; version: number; zoom: number }) {
  const key = `canvas.${id}.${version}`
  const [h, setH] = useState(() => recallHeight(key) ?? AUTO_MIN_H) // the height last seen, else small and grow
  const born = useRef(Date.now()), late = useRef<ReturnType<typeof setTimeout>>(), shown = useRef(h)
  const [error, setError] = useState('')
  shown.current = h
  useEffect(() => () => clearTimeout(late.current), [])
  const onHeight = useCallback((n: number) => {
    clearTimeout(late.current)
    const take = () => { setH(n); rememberHeight(key, n) }
    // A frame reports its empty page before the canvas has drawn: a remembered card must not collapse and grow again.
    const wait = born.current + SETTLE_MS - Date.now()
    if (n >= shown.current || wait <= 0) take()
    else late.current = setTimeout(take, wait)
  }, [key])
  return (
    <>
      {error && <CanvasError id={id} version={version} error={error} />}
      <ResizableEmbed id={id} autoHeight={autoCanvasHeight(h, typeof window === 'undefined' ? undefined : window.innerHeight)}><div className="canvas-point-host"><CanvasFrame frame={frame} id={id} title={title} version={version} zoom={zoom} onHeight={onHeight} onError={setError} />{layer}</div></ResizableEmbed>
    </>
  )
}

/** Chat card for a canvas artifact: the canvas inline (sandboxed, lazy-loaded, resizable) under a slim header whose button opens it in a new tab. */
export function CanvasCard({ id, title, version, agentId, onOpen, history }: { id: string; title: string; version?: number; /** The Bot that made it: without one there is nobody to point things out to. */ agentId?: string; onOpen(background?: boolean): void; history?: ReactNode }) {
  const settings = useAppOptional()?.settings // none outside the provider (the tests, a bare card)
  const root = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(ZOOM_FIT)
  const width = settings?.plugins?.canvas?.htmlWidth
  const frame = useRef<HTMLIFrameElement>(null)
  const point = usePointAsk({
    frame, z: zoom, canvasId: id, agentId: agentId ?? '', version: version ?? 0, title, enabled: !!version && !!agentId, allNotes: false,
    onCramped: () => { if ((frame.current?.clientHeight ?? POINT_MIN_H) >= POINT_MIN_H) return false; requestPointMode(id); onOpen(); return true },
  })
  return (
    <div className={`canvas-card${width === 'chat' || width === 'wide' ? ` canvas-card-${width}` : ''}`} ref={root}>
      <div className="canvas-card-head">
        <Icon name="panel" size={13} /> <strong className="truncate grow">{title}</strong>
        {version && <span className="tnum">v{version}</span>}
        {zoom !== ZOOM_FIT && <Button aria-label={t('Reset zoom')} tip="Reset zoom" onClick={() => setZoom(ZOOM_FIT)} variant="ghost" size="sm" className="tnum">{zoomPct(zoom)}</Button>}
        <span className="card-acts">
          {history}
          {point.toolbar}
          {version && <>
            <Button aria-label={t('Zoom out')} tip="Zoom out" onClick={() => setZoom(zoomOut(zoom))} variant="ghost" size="sm" className="icon"><Icon name="minus" size={13} /></Button>
            <Button aria-label={t('Zoom in')} tip="Zoom in" onClick={() => setZoom(zoomIn(zoom))} variant="ghost" size="sm" className="icon"><Icon name="plus" size={13} /></Button>
            <Button aria-label={t('Full screen')} tip="Full screen" onClick={() => toggleFullscreen(root.current)} variant="ghost" size="sm" className="icon"><Icon name="expand" size={13} /></Button>
          </>}
          <PopOutButton item={{ type: 'canvas', id, title, version }} />
          <Button aria-label={t('Open in new tab')} tip="Open in new tab" onClick={(e) => onOpen(backgroundClick(e))} variant="ghost" size="sm" className="icon"><Icon name="panel" size={13} /></Button>
        </span>
      </div>
      {version && <CanvasBody frame={frame} layer={point.layer} id={id} title={title} version={version} zoom={zoom} />}
    </div>
  )
}
