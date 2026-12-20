import { useState } from 'react'
import { Tip } from '../../ui'
import { Icon } from '../icons'
import { t } from '../../../../shared/i18n'

const SOURCE: Record<string, string> = { routine: 'Routine', heartbeat: 'Heartbeat', task: 'Helper' }
export const sourceLabel = (s: string) => SOURCE[s] ?? s

/** Source badge plus a "Why you're seeing this" disclosure for proactive messages. */
export function ProactiveBadge({ source, why, held }: { source: string; why: string; held?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="proactive">
      <div className="proactive-row">
        {source && <span className="hint">{sourceLabel(source)}</span>}
        {held && <span className="badge warn">{t('Held')}</span>}
        {why && (
          <Tip label={t('Why you\'re seeing this')}><button type="button" className="proactive-why" aria-expanded={open} aria-label={t('Why you\'re seeing this')} onClick={() => setOpen((v) => !v)}>
            <Icon name="info" size={12} />
          </button></Tip>
        )}
      </div>
      {open && why && <div className="proactive-reason">{why}</div>}
    </div>
  )
}
