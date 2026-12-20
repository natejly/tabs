import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import { Icon } from '../../../components/icons'
import type { SlashItem } from './slash'
import { t } from '../../../../../shared/i18n'

export interface SlashListHandle { onKeyDown(e: KeyboardEvent): boolean }

/** The "/" popup: arrow keys move, Enter picks. The editor keeps focus (mouse presses are not allowed to take it). */
export const SlashList = forwardRef<SlashListHandle, { items: SlashItem[]; command(item: SlashItem): void }>(function SlashList({ items, command }, ref) {
  const [at, setAt] = useState(0)
  useEffect(() => setAt(0), [items])
  useEffect(() => { document.getElementById(`ip-slash-${at}`)?.scrollIntoView?.({ block: 'nearest' }) }, [at])
  useImperativeHandle(ref, () => ({
    onKeyDown(e) {
      if (!items.length) return false
      if (e.key === 'ArrowDown') { setAt((i) => (i + 1) % items.length); return true }
      if (e.key === 'ArrowUp') { setAt((i) => (i - 1 + items.length) % items.length); return true }
      if (e.key === 'Enter' || e.key === 'Tab') { const it = items[at]; if (it) command(it); return true }
      return false
    },
  }), [items, at, command])
  return (
    <div className="ip-slash" role="listbox" aria-label={t('Insert a block')}>
      {items.length === 0 && <div className="ip-slash-empty hint">{t('No match')}</div>}
      {items.map((it, i) => (
        <div key={it.id} id={`ip-slash-${i}`} role="option" aria-selected={i === at} className={`ip-slash-row${i === at ? ' on' : ''}`}
          onMouseMove={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); command(it) }}>
          <span className="ip-slash-ico"><Icon name={it.icon} size={15} /></span>
          <span className="ip-slash-txt"><span className="ip-slash-title">{it.title}</span><span className="hint">{it.hint}</span></span>
        </div>
      ))}
    </div>
  )
})
