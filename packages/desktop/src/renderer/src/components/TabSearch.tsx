import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { on } from '../lib/bus'
import { searchTabs } from '../lib/recentTabs'
import { currentItem, stageDispatch, useStage } from '../lib/stage'
import { webUrlOf } from '../lib/webTab'
import { Dialog } from '../ui'
import { Icon } from './icons'
import { TabIcon } from './TabIcon'
import { t } from '../../../shared/i18n'
import { t as tr } from '../../../shared/i18n'
import './stage.css'

/** Tab search (Chrome's ⌘⇧A, in a web tab): type to filter this Bot's open tabs by title or address, Enter or a click switches to one. The ⌘K box and the omnibox's "Switch to tab" rows are the other ways in. */
export function TabSearch() {
  const st = useStage()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  useEffect(() => on('tab-search', () => { setQ(''); setIdx(0); setOpen(true) }), [])
  const bot = currentItem(st)?.botId
  const rows = useMemo(() => (open ? searchTabs(st.items.filter((i) => i.botId === bot && i.kind !== 'pane'), q, (t) => (t.kind === 'web' ? webUrlOf(t.ref) : '')) : []), [open, st.items, bot, q])
  useEffect(() => setIdx(0), [q])
  if (!open) return null
  const pick = (id: string | undefined) => { setOpen(false); if (id) stageDispatch({ t: 'focus', id }) }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) setIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length) }
    else if (e.key === 'Enter') { e.preventDefault(); pick(rows[idx]?.id) }
  }
  return (
    <Dialog bare label={t('Search tabs')} className="palette omni g-surface" scrimClassName="palette-backdrop" onClose={() => setOpen(false)} onKeyDown={onKey}>
      <>
        <div className="palette-input">
          <Icon name="search" />
          <input ref={input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search tabs')} role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={rows.length ? `${listId}-${idx}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} />
          <kbd className="kbd">esc</kbd>
        </div>
        <ul id={listId} className="palette-list ob-list" role="listbox" aria-label={t('Open tabs')}>
          {rows.map((t, i) => (
            <li key={t.id} id={`${listId}-${i}`} role="option" aria-selected={i === idx} className={`ob-row${i === idx ? ' sel' : ''}`} onMouseMove={() => setIdx(i)} onClick={() => pick(t.id)}>
              <span className="ob-ico"><TabIcon tab={t} size={16} /></span>
              <span className="ob-text"><span className="truncate">{t.title}</span></span>
              {t.id === st.current && <span className="ob-hint">{tr('Current')}</span>}
            </li>
          ))}
          {!rows.length && <li className="ob-head">{t('No open tab matches')}</li>}
        </ul>
      </>
    </Dialog>
  )
}
