import type { ReactNode } from 'react'
import { Button } from '../ui'
import { Icon, type IconName } from './icons'
import { t } from '../../../shared/i18n'

/** Chrome's infobar: a full-width bar under the toolbar (icon, message, optional detail, action buttons, close X at the far right). Several stack. */
export function InfoBar({ label, icon, message, detail, actions, onClose }: { label: string; icon: IconName; message: string; detail?: string; actions?: ReactNode; onClose: () => void }) {
  return (
    <div className="infobar" role="region" aria-label={label}>
      <span className="infobar-icon"><Icon name={icon} size={20} /></span>
      <div className="infobar-copy"><span>{message}</span>{detail && <span className="hint">{detail}</span>}</div>
      {actions && <div className="infobar-act">{actions}</div>}
      <Button size="sm" variant="ghost" className="icon" aria-label={t('Close')} onClick={onClose}><Icon name="x" size={14} /></Button>
    </div>
  )
}
