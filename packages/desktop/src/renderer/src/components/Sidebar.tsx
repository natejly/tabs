import type { Agent } from '@grokbot/protocol'
import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useApp, type View } from '../context'
import { agentStatusLabel } from '../lib/groupEntries'
import { navVisible } from '../lib/nav'
import { Avatar } from '../ui'
import { Icon, type IconName } from './icons'

const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: 'tasks', label: 'Tasks', icon: 'tasks' },
  { view: 'routines', label: 'Routines', icon: 'routines' },
  { view: 'library', label: 'Library', icon: 'library' },
  { view: 'apps', label: 'Apps', icon: 'apps' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
]

/** Icon tile with a fixed-position hover/focus tooltip (not clipped by the rail's overflow). */
function Tile({ label, tip = label, active, className = '', onClick, children }: {
  label: string; tip?: string; active?: boolean; className?: string; onClick(): void; children: ReactNode
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const ref = useRef<HTMLButtonElement>(null)
  const show = () => { const r = ref.current!.getBoundingClientRect(); setPos({ x: r.right + 10, y: r.top + r.height / 2 }) }
  return (
    <>
      <button
        ref={ref}
        className={`rail-tile ${className}${active ? ' active' : ''}`}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={onClick}
        onMouseEnter={show}
        onMouseLeave={() => setPos(null)}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && show()}
        onBlur={() => setPos(null)}
      >
        {children}
      </button>
      {pos && createPortal(<div className="rail-tip" role="presentation" style={{ left: pos.x, top: pos.y }}>{tip}</div>, document.body)}
    </>
  )
}

export function Sidebar() {
  const { agents, tasks, selectedId, select, view, setView, setEditor, unread, waitingCount, showAvatars, advancedMode, navigate } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const rooms = agents.filter((a) => a.kind === 'room')
  const runningTasks = tasks.filter((t) => t.status === 'running').length
  const badge: Partial<Record<View, number>> = { tasks: runningTasks }

  const item = (a: Agent) => {
    const active = view === 'chat' && selectedId === a.id
    const isUnread = unread.has(a.id) && !active
    const state = a.status === 'waiting' ? 'Needs your OK' : agentStatusLabel(a.status)
    return (
      <Tile key={a.id} label={a.name} tip={`${a.name} · ${state}`} active={active} className="rail-bot" onClick={() => select(a.id)}>
        {showAvatars ? <Avatar agent={a} size={38} /> : <span className={`dot ${a.status}`} />}
        {isUnread && <span className="unread-dot rail-unread" role="img" aria-label="Unread messages" />}
      </Tile>
    )
  }

  // ArrowUp/Down moves focus between tiles in the scroll list.
  const arrows = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const t = [...e.currentTarget.querySelectorAll<HTMLElement>('.rail-tile')]
    const i = t.indexOf(document.activeElement as HTMLElement)
    t[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    e.preventDefault()
  }

  return (
    <nav className="rail" aria-label="Main">
      <div className="rail-drag" />
      <Tile label="Boathouse" className="rail-mark" onClick={() => navigate('chat')}>
        <svg viewBox="0 0 100 100" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="7" aria-hidden="true">
          <path d="M50,10 C82,10 90,18 90,50 C90,82 82,90 50,90 C18,90 10,82 10,50 C10,18 18,10 50,10 Z" />
          <path d="M33 47q5-5 10 0M57 47q5-5 10 0" strokeLinecap="round" />
        </svg>
      </Tile>
      <hr className="rail-div" />
      <div className="rail-scroll" onKeyDown={arrows}>
        {bots.map(item)}
        <Tile label="New bot" className="rail-add" onClick={() => setEditor({ mode: 'bot' })}><Icon name="plus" size={18} /></Tile>
        <hr className="rail-div" />
        {rooms.map(item)}
        <Tile label="New group chat" className="rail-add" onClick={() => setEditor({ mode: 'room' })}><Icon name="plus" size={18} /></Tile>
      </div>
      <div className="rail-nav">
        {NAV.filter((n) => navVisible(n.view, advancedMode)).map((n) => {
          const count = badge[n.view] ?? 0
          return (
            <Tile key={n.view} label={n.label} active={view === n.view} onClick={() => setView(n.view)}>
              <Icon name={n.icon} size={20} />
              {count > 0 && <span className="badge rail-badge info" aria-label={`${count} running`}>{count}</span>}
              {n.view === 'settings' && waitingCount > 0 && <span className="rail-dot" role="img" aria-label={`${waitingCount} waiting for approval`} />}
            </Tile>
          )
        })}
      </div>
    </nav>
  )
}
