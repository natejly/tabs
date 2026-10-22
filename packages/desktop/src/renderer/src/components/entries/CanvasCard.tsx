import { canvasUrl } from '../../lib/canvasUrl'
import { Icon } from '../icons'

/** Chat card for a canvas artifact: the canvas inline (sandboxed, lazy-loaded) with a button that opens it beside the chat. Same chrome as UiCard. */
export function CanvasCard({ id, title, version, onOpen }: { id: string; title: string; version?: number; onOpen(): void }) {
  return (
    <div className="gu-card-chat">
      <div className="gu-card-head">
        <Icon name="panel" size={13} /> <strong className="truncate grow">{title}</strong>
        {version && <span className="tnum">v{version}</span>}
        <button className="btn sm ghost" onClick={onOpen}>Open in panel</button>
      </div>
      {version && <iframe className="canvas-card-frame" title={title} loading="lazy" sandbox="allow-scripts allow-downloads" src={canvasUrl(id, version)} />}
    </div>
  )
}
