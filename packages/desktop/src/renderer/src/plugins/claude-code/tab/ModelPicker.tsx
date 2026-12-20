import { useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { Button, Popover } from '../../../ui'
import { t } from '../../../../../shared/i18n'

export interface PickerModel { id: string; label: string; fav: boolean }

/** The coding session's model picker: a search box over the model list (name or id), Cmd/Ctrl+1..9 to take a row, arrows and Enter, and per row a favorite star, reorder arrows for favorites and a hide button. */
export function ModelPicker({ anchor, models, current, onPick, onClose, onFavorite, onMove, onHide }: {
  anchor: RefObject<HTMLElement | null>
  models: PickerModel[]
  current: string | undefined
  onPick(id: string): void
  onClose(): void
  onFavorite(id: string): void
  onMove(id: string, dir: -1 | 1): void
  onHide(id: string): void
}) {
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return n ? models.filter((m) => m.label.toLowerCase().includes(n) || m.id.toLowerCase().includes(n)) : models }, [models, q])
  const favs = shown.filter((m) => m.fav)
  const key = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { const m = shown[Number(e.key) - 1]; if (m) { e.preventDefault(); e.stopPropagation(); onPick(m.id); onClose() } return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.min(Math.max(i + (e.key === 'ArrowDown' ? 1 : -1), 0), shown.length - 1)) }
    else if (e.key === 'Enter') { const m = shown[at]; if (m) { e.preventDefault(); onPick(m.id); onClose() } }
  }
  return (
    <Popover anchor={anchor} onClose={onClose} side="top" align="end" role="dialog" label={t('Choose the model')} className="ct-picker" onKeyDown={key}>
      <input className="ct-picker-q" data-autofocus type="search" role="combobox" aria-expanded="true" aria-controls="ct-picker-list" aria-label={t('Search models')} placeholder={t('Search models')} value={q} onChange={(e) => { setQ(e.target.value); setAt(0) }} />
      <div ref={list} id="ct-picker-list" role="listbox" aria-label={t('Models')} className="ct-picker-list">
        {shown.map((m, i) => (
          <div key={m.id} role="option" aria-selected={m.id === current} data-active={i === at || undefined} className="ui-menu-item ct-picker-row" onMouseEnter={() => setAt(i)} onClick={() => { onPick(m.id); onClose() }}>
            <span className="ui-menu-label truncate">{m.label}{m.id !== m.label && m.id !== 'default' && <span className="ct-picker-id"> {m.id}</span>}</span>
            {m.id === current && <span className="ct-picker-now">{t('Current')}</span>}
            <span className="ct-picker-acts" onClick={(e) => e.stopPropagation()}>
              {m.fav && !q && <Button variant="ghost" size="sm" aria-label={`Move ${m.label} up`} disabled={m === favs[0]} onClick={() => onMove(m.id, -1)}>↑</Button>}
              {m.fav && !q && <Button variant="ghost" size="sm" aria-label={`Move ${m.label} down`} disabled={m === favs[favs.length - 1]} onClick={() => onMove(m.id, 1)}>↓</Button>}
              {m.id !== 'default' && <Button variant="ghost" size="sm" aria-label={m.fav ? `Unfavorite ${m.label}` : `Favorite ${m.label}`} aria-pressed={m.fav} icon="pin" onClick={() => onFavorite(m.id)} />}
              {m.id !== 'default' && m.id !== current && <Button variant="ghost" size="sm" aria-label={`Hide ${m.label}`} icon="eyeoff" onClick={() => onHide(m.id)} />}
            </span>
            {i < 9 && <kbd className="ui-kbd">{(navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+') + (i + 1)}</kbd>}
          </div>
        ))}
        {!shown.length && <div className="ct-picker-none">{t('No model matches')}</div>}
      </div>
    </Popover>
  )
}
