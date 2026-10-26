import { useRef, type ReactNode } from 'react'
import { canvasUrl } from '../../lib/canvasUrl'
import { useCanvasHost } from '../../lib/canvasState'
import { Icon } from '../icons'

function CanvasFrame({ id, title, version }: { id: string; title: string; version: number }) {
  const frame = useRef<HTMLIFrameElement>(null)
  useCanvasHost(frame, id)
  return <iframe ref={frame} className="canvas-card-frame" title={title} loading="lazy" sandbox="allow-scripts allow-downloads" src={canvasUrl(id, version)} />
}

/** Chat card for a canvas artifact: the canvas inline (sandboxed, lazy-loaded) with a button that opens it beside the chat. Same chrome as UiCard. */
export function CanvasCard({ id, title, version, onOpen, history }: { id: string; title: string; version?: number; onOpen(): void; history?: ReactNode }) {
  return (
    <div className="gu-card-chat">
      <div className="gu-card-head">
        <Icon name="panel" size={13} /> <strong className="truncate grow">{title}</strong>
        {version && <span className="tnum">v{version}</span>}
        {history}
        <button className="btn sm ghost" onClick={onOpen}>Open in panel</button>
      </div>
      {version && <CanvasFrame id={id} title={title} version={version} />}
    </div>
  )
}
