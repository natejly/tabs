import { useEffect, useState, type Dispatch, type KeyboardEvent, type PointerEvent } from 'react'
import { useApp } from '../context'
import { tabKey, type PanelAction, type PanelState } from '../lib/panel'
import { Tip } from '../ui'
import { Icon } from './icons'
import { Viewer } from './Viewer'

const KEY = 'boathouse.panelWidth'
const MIN = 320
const DEFAULT = 520
const maxW = () => Math.max(MIN, Math.round(window.innerWidth * 0.7))
const clamp = (n: number) => Math.min(maxW(), Math.max(MIN, n))
const readWidth = () => {
  try { const n = Number(localStorage.getItem(KEY)); return n ? clamp(n) : DEFAULT } catch { return DEFAULT }
}

export function SidePanel({ state, dispatch }: { state: PanelState; dispatch: Dispatch<PanelAction> }) {
  const { openInLibrary } = useApp()
  const [width, setWidth] = useState(readWidth)
  useEffect(() => { try { localStorage.setItem(KEY, String(width)) } catch { /* private mode etc. */ } }, [width])

  const active = state.tabs.find((t) => tabKey(t) === state.active)
  if (!active) return null

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return
    setWidth(clamp(e.currentTarget.parentElement!.getBoundingClientRect().right - e.clientX))
  }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); setWidth((w) => clamp(w + 24)) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); setWidth((w) => clamp(w - 24)) }
  }

  return (
    <aside className="side-panel" style={{ width }} aria-label="Viewer">
      <div className="panel-resize" role="separator" aria-orientation="vertical" aria-label="Resize panel" tabIndex={0}
        aria-valuenow={width} aria-valuemin={MIN} onKeyDown={key}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={drag} />
      {state.tabs.length > 1 && (
        <div className="panel-tabs" role="tablist">
          {state.tabs.map((t) => {
            const k = tabKey(t)
            return (
              <div key={k} className={`panel-tab${k === state.active ? ' on' : ''}`}>
                <button role="tab" aria-selected={k === state.active} className="truncate" onClick={() => dispatch({ t: 'open', item: t })}>
                  <Icon name={t.type === 'canvas' ? 'panel' : 'file'} size={12} /> {t.title}
                </button>
                <Tip label="Close tab"><button className="panel-tab-x" aria-label={`Close ${t.title}`} onClick={() => dispatch({ t: 'close', id: k })}><Icon name="x" size={10} /></button></Tip>
              </div>
            )
          })}
        </div>
      )}
      <Viewer key={tabKey(active)} item={active}
        onClose={() => dispatch({ t: 'close', id: tabKey(active) })}
        onLibrary={() => openInLibrary(active)} />
    </aside>
  )
}
