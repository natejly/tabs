import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useApp } from '../../context'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { Icon, type IconName } from '../../components/icons'
import { Tip } from '../../ui'
import { usePointAsk } from './CanvasPoint'
import { ZOOM_FIT, ZOOM_MAX, ZOOM_MIN, zoomIn, zoomOut, zoomPct, zoomStyle } from '../../lib/canvasZoom'

const PRESENCE_MS = 4000

/** The canvas body: the frame (or its source) edge to edge, with controls floating over it. Title, version and pop-out belong to the viewer header above. */
export function CanvasSurface({ canvasId, agentId, frame, source, children, tools, version, title }: {
  canvasId: string
  agentId: string
  frame: RefObject<HTMLIFrameElement | null>
  /** Showing the source instead of the frame: no zoom. */
  source?: boolean
  /** The frame or the source text, rendered inside the surface. */
  children(zoom: React.CSSProperties): ReactNode
  /** What a point-and-ask message names: the canvas title and the version on screen. */
  version: number
  title: string
  tools: { label: string; icon: IconName; pressed?: boolean; onClick(): void }[]
}) {
  const { agents, subscribeCanvas } = useApp()
  const [z, setZ] = useState(ZOOM_FIT)
  const [editing, setEditing] = useState(false)
  const { toolbar: point, layer } = usePointAsk({ frame, z, canvasId, agentId, version, title, enabled: !source })
  const bot = agents.find((a) => a.id === agentId)
  const idle = useRef(false)
  idle.current = bot?.status === 'idle' // a ref: a status change must not tear down the running timer
  // ponytail: the event carries no author, so a write while the owning Bot is idle (owner restore, Claude Code) shows no chip; add an author to the SSE message to be exact.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const off = subscribeCanvas((m) => {
      if (m.type !== 'updated' || m.id !== canvasId || idle.current) return
      setEditing(true)
      clearTimeout(t)
      t = setTimeout(() => setEditing(false), PRESENCE_MS)
    })
    return () => { off(); clearTimeout(t); setEditing(false) }
  }, [subscribeCanvas, canvasId])
  return (
    <div className="canvas-surface">
      {children(source ? {} : zoomStyle(z))}
      {layer}
      {editing && (
        <div className="canvas-chip" role="status" aria-label={`${bot?.name ?? 'A Bot'} is editing`}>
          <BotCrewmate agent={bot ?? { id: agentId, name: 'Bot' }} mood="working" size={20} />
          <span className="truncate">{bot?.name ?? 'Bot'} is editing</span>
        </div>
      )}
      <div className="canvas-tools" role="toolbar" aria-label="Canvas tools">
        {tools.map((t) => (
          <Tip key={t.label} label={t.label}><button type="button" className="btn sm ghost icon" aria-label={t.label} aria-pressed={t.pressed} onClick={t.onClick}><Icon name={t.icon} size={14} /></button></Tip>
        ))}
        {point}
      </div>
      {!source && (
        <div className="canvas-zoom" role="group" aria-label="Zoom">
          <Tip label="Zoom out"><button type="button" className="btn sm ghost icon" aria-label="Zoom out" disabled={z <= ZOOM_MIN} onClick={() => setZ(zoomOut)}><Icon name="minus" size={14} /></button></Tip>
          <span className="canvas-zoom-pct tnum" aria-live="polite">{zoomPct(z)}</span>
          <Tip label="Zoom in"><button type="button" className="btn sm ghost icon" aria-label="Zoom in" disabled={z >= ZOOM_MAX} onClick={() => setZ(zoomIn)}><Icon name="plus" size={14} /></button></Tip>
          <Tip label="Fit to width (100%)"><button type="button" className="btn sm ghost" aria-label="Fit" disabled={z === ZOOM_FIT} onClick={() => setZ(ZOOM_FIT)}>Fit</button></Tip>
        </div>
      )}
    </div>
  )
}
