import type { ReactNode } from 'react'
import { backgroundClick } from '../../lib/openClick'
import { Icon, type IconName } from '../../components/icons'
import { t } from '../../../../shared/i18n'

/** Compact Claude-style chat card: page picture, title, type. The whole top is one button; version, History and the file menu sit in a bar overlaid on the picture's top edge that shows on hover or focus (always visible, in flow, on touch). */
export function DocCard({ name, label, icon, thumb, gone, flash, onOpen, actions }: { name: string; label: string; icon: IconName; thumb: ReactNode; gone?: boolean; flash?: boolean; /** `background`: ⌘/Ctrl-click or middle-click, open without taking focus. */ onOpen(background?: boolean): void; actions?: ReactNode }) {
  return (
    <div className={`doc-card${flash ? ' flash' : ''}${gone ? ' gone' : ''}`}>
      <button type="button" className="doc-card-open" aria-label={gone ? `${name} (deleted)` : `Open ${name}`} disabled={gone} onClick={(e) => onOpen(backgroundClick(e))} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onOpen(true) } }}>
        {!gone && thumb}
        <strong className="doc-card-title">{name}</strong>
        <span className="doc-card-type"><Icon name={icon} size={12} /> {gone ? t('Deleted') : label}</span>
      </button>
      {actions && <div className="doc-card-actions">{actions}</div>}
    </div>
  )
}
