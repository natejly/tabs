import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { chordOf, effective } from '../../../../../shared/keybindings'
import { Icon } from '../../../components/icons'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { useApp } from '../../../context'
import { Button, Popover } from '../../../ui'
import { pickerSections, stepEngine, type PickerEngine, type PickerModel } from './modelPickerModel'
import { modelRows } from '../modelNames'
import { t } from '../../../../../shared/i18n'

export type { PickerModel } from './modelPickerModel'
const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')

/**
 * The coding session's model picker: a search box over one list of models (name or id), Favorites first, older ones folded under Legacy. No harness is shown or chosen: this session's models lead, and
 * until the thread's first message (`canChangeProvider`) the models of every other engine that can run follow; picking one moves the session there with Continue on. Cmd/Ctrl+1..9 takes a row, arrows and Enter pick,
 * and Cmd/Ctrl+Shift+Up and Down jump to the previous or next engine's first model (appChords modelprev and modelnext). Per row of this session's own engine: a favorite star, reorder arrows for favorites and a hide button.
 */
export function ModelPicker({ anchor, models, current, engine, engines, canChangeProvider, onPick, onPickOther, onClose, onFavorite, onMove, onHide }: {
  anchor: RefObject<HTMLElement | null>
  /** This session's engine's models (arranged: favorites first, hidden ones removed). */
  models: PickerModel[]
  current: string | undefined
  /** This session's engine and every coding engine (loaded when the picker opens; empty while loading). */
  engine: string
  engines: PickerEngine[]
  canChangeProvider: boolean
  onPick(id: string): void
  onPickOther(engine: string, model: string): void
  onClose(): void
  onFavorite(id: string): void
  onMove(id: string, dir: -1 | 1): void
  onHide(id: string): void
}) {
  const { settings } = useApp()
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const [legacyOpen, setLegacyOpen] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const rows: PickerModel[] = useMemo(() => {
    const mine = engines.find((e) => e.id === engine) ?? { id: engine, label: engine }
    const all = modelRows([{ ...mine, ready: true, models }, ...(canChangeProvider ? engines.filter((e) => e.id !== engine) : [])], engine)
    return all.map((m) => ({ id: m.id, label: m.name, engine: m.engine, fav: m.engine === engine && !!models.find((x) => x.id === m.id)?.fav, ...(m.via ? { via: m.via } : {}) }))
  }, [models, engines, engine, canChangeProvider])
  const sec = useMemo(() => pickerSections(rows, q, current), [rows, q, current])
  const shown = [...sec.main, ...(legacyOpen ? sec.legacy : [])]
  const favs = shown.filter((m) => m.fav)
  const take = (m: PickerModel | undefined) => { if (!m) return; if (m.engine === engine) onPick(m.id); else onPickOther(m.engine!, m.id); onClose() }
  const step = (dir: -1 | 1) => { const ids = [...new Set(shown.map((m) => m.engine!))], to = stepEngine(ids, shown[at]?.engine ?? engine, dir); setAt(Math.max(shown.findIndex((m) => m.engine === to), 0)) }
  const key = (e: KeyboardEvent) => {
    const chord = chordOf(e.nativeEvent, mac), rules = effective(settings.keybindings ?? [])
    if (chord && chord === rules.modelprev?.key) { e.preventDefault(); e.stopPropagation(); step(-1); return }
    if (chord && chord === rules.modelnext?.key) { e.preventDefault(); e.stopPropagation(); step(1); return }
    if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { const m = shown[Number(e.key) - 1]; if (m) { e.preventDefault(); e.stopPropagation(); take(m) } return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.min(Math.max(i + (e.key === 'ArrowDown' ? 1 : -1), 0), shown.length - 1)) }
    else if (e.key === 'Enter') { const m = shown[at]; if (m) { e.preventDefault(); take(m) } }
  }
  const row = (m: PickerModel, i: number) => {
    const own = m.engine === engine, now = own && m.id === current
    return <div key={`${m.engine}:${m.id}`} role="option" aria-selected={now} data-engine={m.engine} data-active={i === at || undefined} className="ui-menu-item ct-picker-row" onMouseEnter={() => setAt(i)} onClick={() => take(m)}>
      <ProviderLogo model={m.id} engine={m.engine!} size={16} fallback={<Icon name="code" size={16} />} />
      <span className="ui-menu-label truncate">{m.label}{m.via && <span className="ct-picker-id"> {t('via {engine}', { engine: m.via })}</span>}</span>
      {now && <span className="ct-picker-now">{t('Current')}</span>}
      {own && <span className="ct-picker-acts" onClick={(e) => e.stopPropagation()}>
        {m.fav && !q && <Button variant="ghost" size="sm" aria-label={`Move ${m.label} up`} disabled={m === favs[0]} onClick={() => onMove(m.id, -1)}>↑</Button>}
        {m.fav && !q && <Button variant="ghost" size="sm" aria-label={`Move ${m.label} down`} disabled={m === favs[favs.length - 1]} onClick={() => onMove(m.id, 1)}>↓</Button>}
        {m.id !== 'default' && <Button variant="ghost" size="sm" aria-label={m.fav ? `Unfavorite ${m.label}` : `Favorite ${m.label}`} aria-pressed={m.fav} icon="pin" onClick={() => onFavorite(m.id)} />}
        {m.id !== 'default' && m.id !== current && <Button variant="ghost" size="sm" aria-label={`Hide ${m.label}`} icon="eyeoff" onClick={() => onHide(m.id)} />}
      </span>}
      {i < 9 && <kbd className="ui-kbd">{(mac ? '⌘' : 'Ctrl+') + (i + 1)}</kbd>}
    </div>
  }
  return (
    <Popover anchor={anchor} onClose={onClose} side="top" align="end" role="dialog" label={t('Choose the model')} className="ct-picker" onKeyDown={key}>
      <div className="ct-picker-main">
        <input className="ct-picker-q" data-autofocus type="search" role="combobox" aria-expanded="true" aria-controls="ct-picker-list" aria-label={t('Search models')} placeholder={t('Search models')} value={q} onChange={(e) => { setQ(e.target.value); setAt(0) }} />
        <div ref={list} id="ct-picker-list" role="listbox" aria-label={t('Models')} className="ct-picker-list">
          {sec.main.map((m, i) => row(m, i))}
          {sec.legacy.length > 0 && <Button variant="ghost" size="sm" className="ct-picker-fold" aria-expanded={legacyOpen} onClick={() => setLegacyOpen((o) => !o)}>{t('Legacy ({length})', { length: sec.legacy.length })}</Button>}
          {legacyOpen && sec.legacy.map((m, i) => row(m, sec.main.length + i))}
          {!shown.length && <div className="ct-picker-none">{rows.length ? t('No model matches') : t('No models listed')}</div>}
        </div>
      </div>
    </Popover>
  )
}
