import type { Dispatch } from 'react'
import { useApp } from '../context'
import { tabKey, type PanelAction, type PanelState } from '../lib/panel'
import { Tip } from '../ui'
import { Icon } from './icons'
import { Splitter, usePane } from './Splitter'
import { Viewer } from './Viewer'

const maxW = () => Math.max(320, Math.round(window.innerWidth * 0.7))

export function SidePanel({ state, dispatch }: { state: PanelState; dispatch: Dispatch<PanelAction> }) {
  const pane = usePane('boathouse.panelWidth', 520, 320, maxW)

  const active = state.tabs.find((t) => tabKey(t) === state.active)
  if (!active) return null

  return (
    <aside className="side-panel" style={{ width: pane.size }} aria-label="Viewer">
      <Splitter pane={pane} edge="left" label="Resize panel" />
      {state.tabs.length > 1 && (
        <div className="panel-tabs" role="tablist">
          {state.tabs.map((t) => {
            const k = tabKey(t)
            return (
              <div key={k} className={`panel-tab${k === state.active ? ' on' : ''}`}>
                <button role="tab" aria-selected={k === state.active} className="truncate" onClick={() => dispatch({ t: 'open', item: t })}>
                  <Icon name={t.type === 'canvas' || t.type === 'ui' ? 'panel' : 'file'} size={12} /> {t.title}
                </button>
                <Tip label="Close tab"><button className="panel-tab-x" aria-label={`Close ${t.title}`} onClick={() => dispatch({ t: 'close', id: k })}><Icon name="x" size={10} /></button></Tip>
              </div>
            )
          })}
        </div>
      )}
      <Viewer key={tabKey(active)} item={active}
        onClose={() => dispatch({ t: 'close', id: tabKey(active) })} />
    </aside>
  )
}
