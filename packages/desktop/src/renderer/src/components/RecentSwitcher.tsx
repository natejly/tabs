import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { recentList, stepRecent, visit } from '../lib/recentTabs'
import { stageDispatch, stageGet, stageSubscribe, useStage } from '../lib/stage'
import { TabIcon } from './TabIcon'
import { t } from '../../../shared/i18n'
import { t as tr } from '../../../shared/i18n'
import './stage.css'

let visits: string[] = [] // tab ids, last shown first; lives for the window so a remount keeps it
const note = () => { const id = stageGet().current; if (id && visits[0] !== id) visits = visit(visits, id) }

/**
 * The recent-tab switcher: Ctrl+Alt+Tab (and Ctrl+Tab when Settings > Keybindings says so) lists up to ten tabs by last visit. Each further Tab press steps down the list, releasing the modifier opens the pick, Esc cancels.
 * A rebound key with no modifier to release switches straight to the previous tab. Model: lib/recentTabs.ts.
 */
export function RecentSwitcher() {
  const { settings } = useApp()
  const st = useStage()
  const [sel, setSel] = useState<number | null>(null)
  const open = sel !== null
  const list = useMemo(() => recentList(visits, st.items.map((i) => i.id)), [st.items, st.current, open]) // eslint-disable-line react-hooks/exhaustive-deps -- visits is a module list; the open state re-reads it
  const L = useRef(list); L.current = list
  const S = useRef(sel); S.current = sel
  const ctrlTab = settings.recentSwitcher === true
  useEffect(() => { note(); return stageSubscribe(note) }, [])
  useEffect(() => {
    const step = (dir: 1 | -1, held: boolean) => {
      const l = L.current
      if (l.length < 2) return
      if (!held) { stageDispatch({ t: 'focus', id: l[1]! }); return } // nothing to release: go straight to the previous tab
      setSel(stepRecent(l.length, S.current, dir))
    }
    const done = (pick: boolean) => { const l = L.current, i = S.current; setSel(null); if (pick && i !== null && l[i]) stageDispatch({ t: 'focus', id: l[i]! }) }
    const offBus = on('recent-switch', (d) => { const ev = window.event; step(d === -1 ? -1 : 1, ev instanceof KeyboardEvent && (ev.ctrlKey || ev.metaKey || ev.altKey)) })
    const down = (e: KeyboardEvent) => {
      if (ctrlTab && e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector('[role="dialog"]')) { e.preventDefault(); e.stopImmediatePropagation(); step(e.shiftKey ? -1 : 1, true); return }
      if (S.current === null) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(false) }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); done(true) }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); step(e.key === 'ArrowDown' ? 1 : -1, true) }
    }
    const up = (e: KeyboardEvent) => { if (S.current !== null && (e.key === 'Control' || e.key === 'Meta' || e.key === 'Alt')) done(true) }
    const blur = () => { if (S.current !== null) done(false) }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => { offBus(); window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('blur', blur) }
  }, [ctrlTab])
  if (!open) return null
  const byId = new Map(st.items.map((i) => [i.id, i]))
  return (
    <div className="modal-backdrop palette-backdrop rs-backdrop" onMouseDown={() => setSel(null)}>
      <div className="palette ob g-surface" role="listbox" aria-label={t('Recent tabs')} onMouseDown={(e) => e.stopPropagation()}>
        <ul className="palette-list ob-list">
          {list.map((id, i) => {
            const t = byId.get(id)
            return t && (
              <li key={id} role="option" aria-selected={i === sel} className={`ob-row${i === sel ? ' sel' : ''}`} onMouseMove={() => setSel(i)} onClick={() => { setSel(null); stageDispatch({ t: 'focus', id }) }}>
                <span className="ob-ico"><TabIcon tab={t} size={16} /></span>
                <span className="ob-text"><span className="truncate">{t.title}</span></span>
                {i === 0 && <span className="ob-hint">{tr('Current')}</span>}
              </li>
            )
          })}
        </ul>
        <div className="omni-foot"><span><kbd className="kbd">⇥</kbd> {t('next')}</span><span><kbd className="kbd">esc</kbd> {t('cancel')}</span><span>{t('release to open')}</span></div>
      </div>
    </div>
  )
}
