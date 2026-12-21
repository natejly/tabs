import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { chordOf, effective } from '../../../../../shared/keybindings'
import { Icon } from '../../../components/icons'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { useApp } from '../../../context'
import { Button, Popover } from '../../../ui'
import { pickerSections, stepEngine, type PickerEngine, type PickerModel } from './modelPickerModel'
import { t } from '../../../../../shared/i18n'

export type { PickerModel } from './modelPickerModel'
const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')

/**
 * The coding session's model picker, after T3's: a provider list down the left (every coding engine with its sign-in state), then a search box over the shown provider's models (name or id), Favorites first,
 * older models folded under Legacy. Cmd/Ctrl+1..9 takes a row, arrows and Enter pick, and Cmd/Ctrl+Shift+Up and Down switch provider (appChords modelprev and modelnext). Per row of this session's own engine: a favorite star,
 * reorder arrows for favorites and a hide button. Another provider's models can be picked only while the thread has no first message (`canChangeProvider`): the session then moves to it with Continue on.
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
  const [shownId, setShownId] = useState(engine)
  const [legacyOpen, setLegacyOpen] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const own = shownId === engine
  const rail = useMemo(() => (engines.some((e) => e.id === engine) ? engines : [{ id: engine, label: engine, ready: true, models: [] }, ...engines]), [engines, engine])
  const rows: PickerModel[] = useMemo(() => (own ? models : (rail.find((e) => e.id === shownId)?.models ?? []).map((m) => ({ id: m.id, label: m.label, fav: false }))), [own, models, rail, shownId])
  const sec = useMemo(() => pickerSections(rows, q, own ? current : undefined), [rows, q, own, current])
  const shown = [...sec.main, ...(legacyOpen ? sec.legacy : [])]
  const favs = shown.filter((m) => m.fav)
  const shownEng = rail.find((e) => e.id === shownId)
  const locked = !own && (!canChangeProvider || !shownEng?.ready) // another provider's model is only a pick before the thread starts, and only if it is signed in
  const lockWhy = !shownEng?.ready ? (shownEng?.hint ?? 'Not signed in') : 'A thread keeps its provider after its first message. Use Continue on… to carry the work over.'
  useEffect(() => { setAt(0) }, [shownId])
  const take = (m: PickerModel | undefined) => { if (!m || locked) return; if (own) onPick(m.id); else onPickOther(shownId, m.id); onClose() }
  const step = (dir: -1 | 1) => { setShownId((id) => stepEngine(rail.map((e) => e.id), id, dir)); setQ('') }
  const key = (e: KeyboardEvent) => {
    const chord = chordOf(e.nativeEvent, mac), rules = effective(settings.keybindings ?? [])
    if (chord && chord === rules.modelprev?.key) { e.preventDefault(); e.stopPropagation(); step(-1); return }
    if (chord && chord === rules.modelnext?.key) { e.preventDefault(); e.stopPropagation(); step(1); return }
    if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { const m = shown[Number(e.key) - 1]; if (m) { e.preventDefault(); e.stopPropagation(); take(m) } return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.min(Math.max(i + (e.key === 'ArrowDown' ? 1 : -1), 0), shown.length - 1)) }
    else if (e.key === 'Enter') { const m = shown[at]; if (m) { e.preventDefault(); take(m) } }
  }
  const row = (m: PickerModel, i: number) => (
    <div key={m.id} role="option" aria-selected={own && m.id === current} aria-disabled={locked || undefined} title={locked ? lockWhy : undefined} data-active={i === at || undefined} className="ui-menu-item ct-picker-row" onMouseEnter={() => setAt(i)} onClick={() => take(m)}>
      <span className="ui-menu-label truncate">{m.label}{m.id !== m.label && m.id !== 'default' && <span className="ct-picker-id"> {m.id}</span>}</span>
      {own && m.id === current && <span className="ct-picker-now">{t('Current')}</span>}
      {own && <span className="ct-picker-acts" onClick={(e) => e.stopPropagation()}>
        {m.fav && !q && <Button variant="ghost" size="sm" aria-label={`Move ${m.label} up`} disabled={m === favs[0]} onClick={() => onMove(m.id, -1)}>↑</Button>}
        {m.fav && !q && <Button variant="ghost" size="sm" aria-label={`Move ${m.label} down`} disabled={m === favs[favs.length - 1]} onClick={() => onMove(m.id, 1)}>↓</Button>}
        {m.id !== 'default' && <Button variant="ghost" size="sm" aria-label={m.fav ? `Unfavorite ${m.label}` : `Favorite ${m.label}`} aria-pressed={m.fav} icon="pin" onClick={() => onFavorite(m.id)} />}
        {m.id !== 'default' && m.id !== current && <Button variant="ghost" size="sm" aria-label={`Hide ${m.label}`} icon="eyeoff" onClick={() => onHide(m.id)} />}
      </span>}
      {i < 9 && <kbd className="ui-kbd">{(mac ? '⌘' : 'Ctrl+') + (i + 1)}</kbd>}
    </div>
  )
  return (
    <Popover anchor={anchor} onClose={onClose} side="top" align="end" role="dialog" label={t('Choose the model')} className="ct-picker ct-picker-wide" onKeyDown={key}>
      <div className="ct-picker-rail" role="group" aria-label={t('Providers')} data-testid="ct-picker-rail">
        {rail.map((e) => (
          <Button key={e.id} variant="ghost" size="sm" className={`ct-picker-prov${e.id === shownId ? ' on' : ''}`} aria-pressed={e.id === shownId} aria-label={`${e.label}${e.ready ? '' : `, ${e.hint ?? 'not signed in'}`}`} title={e.ready ? e.label : (e.hint ?? t('Not signed in'))} onClick={() => { setShownId(e.id); setQ('') }}>
            <ProviderLogo model={undefined} engine={e.id} size={16} fallback={<Icon name="code" size={16} />} />
            <span className="truncate">{e.label}</span>
            <span className={`ct-picker-dot${e.ready ? ' ok' : ''}`} aria-hidden="true" />
          </Button>
        ))}
      </div>
      <div className="ct-picker-main">
        <input className="ct-picker-q" data-autofocus type="search" role="combobox" aria-expanded="true" aria-controls="ct-picker-list" aria-label={t('Search models')} placeholder={t('Search models')} value={q} onChange={(e) => { setQ(e.target.value); setAt(0) }} />
        {!own && <p className="ct-picker-note" role="status">{shownEng?.ready ? (canChangeProvider ? `Picking one moves this session to ${shownEng.label}.` : lockWhy) : `${shownEng?.label ?? ''}: ${shownEng?.hint ?? 'not signed in'}`}</p>}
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
