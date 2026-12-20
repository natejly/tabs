import { useState, type ReactNode, type RefObject } from 'react'
import type { Routine } from '@boathouse/protocol'
import { useApp } from '../../context'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { Icon, type IconName } from '../../components/icons'
import { Tip, Button } from '../../ui'
import { useCanvasPresence } from './CanvasLive'
import { usePointAsk } from './CanvasPoint'
import { ZOOM_FIT, ZOOM_MAX, ZOOM_MIN, zoomIn, zoomOut, zoomPct, zoomStyle } from '../../lib/canvasZoom'
import { t } from '../../../../shared/i18n'

/** The canvas body: the frame (or its source) edge to edge, with controls floating over it. Title, version and pop-out belong to the viewer header above. */
export function CanvasSurface({ canvasId, agentId, frame, source, children, tools, version, title, routine }: {
  canvasId: string
  agentId: string
  /** The routine keeping this canvas updated, if any: its run shows the presence chip. */
  routine?: Routine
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
  const { agents } = useApp()
  const [z, setZ] = useState(ZOOM_FIT)
  const { toolbar: point, layer } = usePointAsk({ frame, z, canvasId, agentId, version, title, enabled: !source })
  const bot = agents.find((x) => x.id === agentId)
  const presence = useCanvasPresence(canvasId, routine)
  return (
    <div className="canvas-surface">
      {children(source ? {} : zoomStyle(z))}
      {layer}
      {presence && (
        <div className="canvas-chip" role="status" aria-label={`${bot?.name ?? 'A Bot'} is ${presence === 'refresh' ? 'updating' : 'editing'}`}>
          <BotCrewmate agent={bot ?? { id: agentId, name: 'Bot' }} mood="working" size={20} />
          <span className="truncate">{presence === 'refresh' ? t('Updating…') : `${bot?.name ?? 'Bot'} is editing`}</span>
        </div>
      )}
      <div className="canvas-tools" role="toolbar" aria-label={t('Canvas tools')}>
        {tools.map((t) => (
          <Tip key={t.label} label={t.label}><Button type="button" aria-label={t.label} aria-pressed={t.pressed} onClick={t.onClick} variant="ghost" size="sm" className="icon"><Icon name={t.icon} size={14} /></Button></Tip>
        ))}
        {point}
      </div>
      {!source && (
        <div className="canvas-zoom" role="group" aria-label={t('Zoom')}>
          <Tip label={t('Zoom out')}><Button type="button" aria-label={t('Zoom out')} disabled={z <= ZOOM_MIN} onClick={() => setZ(zoomOut)} variant="ghost" size="sm" className="icon"><Icon name="minus" size={14} /></Button></Tip>
          <span className="canvas-zoom-pct tnum" aria-live="polite">{zoomPct(z)}</span>
          <Tip label={t('Zoom in')}><Button type="button" aria-label={t('Zoom in')} disabled={z >= ZOOM_MAX} onClick={() => setZ(zoomIn)} variant="ghost" size="sm" className="icon"><Icon name="plus" size={14} /></Button></Tip>
          <Tip label={t('Fit to width (100%)')}><Button type="button" aria-label={t('Fit')} disabled={z === ZOOM_FIT} onClick={() => setZ(ZOOM_FIT)} variant="ghost" size="sm">{t('Fit')}</Button></Tip>
        </div>
      )}
    </div>
  )
}
