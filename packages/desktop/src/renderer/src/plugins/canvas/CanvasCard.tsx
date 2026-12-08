import { useEffect, useRef, useState, type ReactNode } from 'react'
import { backgroundClick } from '../../lib/openClick'
import { canvasUrl } from '../../lib/canvasUrl'
import { parseCanvasMsg, useCanvasHost } from '../../lib/canvasState'
import { AUTO_MIN_H, autoCanvasHeight } from '../../lib/embedSize'
import { Icon } from '../../components/icons'
import { PopOutButton } from '../../components/PopOutButton'
import { ResizableEmbed } from '../../components/ResizableEmbed'
import { Button } from '../../ui'

function CanvasFrame({ id, title, version, onHeight }: { id: string; title: string; version: number; onHeight(h: number): void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  useCanvasHost(frame, id)
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = parseCanvasMsg(e.data)
      if (m?.t === 'canvas-height') onHeight(m.h)
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [onHeight])
  return <iframe ref={frame} title={title} loading="lazy" sandbox="allow-scripts allow-downloads" src={canvasUrl(id, version)} />
}

function CanvasBody({ id, title, version }: { id: string; title: string; version: number }) {
  const [h, setH] = useState(AUTO_MIN_H) // a frame never reports under its own height, so start small and grow
  return <ResizableEmbed id={id} autoHeight={autoCanvasHeight(h, typeof window === 'undefined' ? undefined : window.innerHeight)}><CanvasFrame id={id} title={title} version={version} onHeight={setH} /></ResizableEmbed>
}

/** Chat card for a canvas artifact: the canvas inline (sandboxed, lazy-loaded, resizable) under a slim header whose button opens it in a new tab. */
export function CanvasCard({ id, title, version, onOpen, history }: { id: string; title: string; version?: number; onOpen(background?: boolean): void; history?: ReactNode }) {
  return (
    <div className="canvas-card">
      <div className="canvas-card-head">
        <Icon name="panel" size={13} /> <strong className="truncate grow">{title}</strong>
        {version && <span className="tnum">v{version}</span>}
        {history}
        <PopOutButton item={{ type: 'canvas', id, title, version }} />
        <Button aria-label="Open in new tab" tip="Open in new tab" onClick={(e) => onOpen(backgroundClick(e))} variant="ghost" size="sm" className="icon"><Icon name="panel" size={13} /></Button>
      </div>
      {version && <CanvasBody id={id} title={title} version={version} />}
    </div>
  )
}
