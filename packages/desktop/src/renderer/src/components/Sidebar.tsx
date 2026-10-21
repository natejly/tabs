import type { Agent } from '@grokbot/protocol'
import type { ReactNode } from 'react'
import { useApp, type View } from '../context'
import { agentStatusLabel } from '../lib/groupEntries'
import { useState } from 'react'
import { api } from '../api'
import { Avatar, BoathouseMark, ContextMenu, Tip } from '../ui'
import { Icon, type IconName } from './icons'

const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: 'library', label: 'Library', icon: 'library' },
  { view: 'apps', label: 'Apps', icon: 'apps' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
]

/** Icon tile with a shared tooltip. */
function Tile({ label, tip = label, active, className = '', onClick, onContextMenu, children }: {
  label: string; tip?: string; active?: boolean; className?: string; onClick(): void; onContextMenu?(e: React.MouseEvent): void; children: ReactNode
}) {
  return (
    <Tip label={tip} side="right">
      <button className={`rail-tile ${className}${active ? ' active' : ''}`} aria-label={label} aria-current={active ? 'page' : undefined} onClick={onClick} onContextMenu={onContextMenu}>
        {children}
      </button>
    </Tip>
  )
}

export function Sidebar() {
  const { agents, tasks, selectedId, select, view, setView, setEditor, unread, waitingCount, navigate, inboxUnread } = useApp()
  const [menu, setMenu] = useState<{ agent: Agent; x: number; y: number; confirm: boolean } | null>(null)
  const ctx = (a?: Agent) => a ? (e: React.MouseEvent) => { e.preventDefault(); setMenu({ agent: a, x: e.clientX, y: e.clientY, confirm: false }) } : undefined
  const allBots = agents.filter((a) => a.kind === 'bot')
  // The mark is the default chat: the main Bot, else the first Bot.
  const home = allBots.find((a) => a.isMain) ?? allBots[0]
  const bots = allBots.filter((a) => a !== home)
  const rooms = agents.filter((a) => a.kind === 'room')
  const runningTasks = tasks.filter((t) => t.status === 'running').length
  const badge: Partial<Record<View, number>> = { tasks: runningTasks }

  const state = (a: Agent) => `${a.name} · ${a.status === 'waiting' ? 'Needs your OK' : agentStatusLabel(a.status)}`
  const item = (a: Agent) => {
    const active = view === 'chat' && selectedId === a.id
    const isUnread = unread.has(a.id) && !active
    return (
      <Tile key={a.id} label={a.name} tip={state(a)} active={active} className="rail-bot" onClick={() => select(a.id)} onContextMenu={ctx(a)}>
        {<Avatar agent={a} size={38} />}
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
      <Tile label="Agent inbox" tip={inboxUnread > 0 ? `Agent inbox · ${inboxUnread} unread` : 'Agent inbox'} className="rail-bell" active={view === 'inbox'} onClick={() => setView('inbox')}>
        <Icon name="bell" size={20} />
        {inboxUnread > 0 && <span className="badge rail-badge accent" aria-label={`${inboxUnread} unread`}>{inboxUnread > 99 ? '99+' : inboxUnread}</span>}
      </Tile>
      <Tile
        label={home?.name ?? 'Boathouse'} tip={home ? state(home) : 'Boathouse'} className="rail-mark"
        active={!!home && view === 'chat' && selectedId === home.id} onClick={() => home ? select(home.id) : navigate('chat')} onContextMenu={ctx(home)}
      >
        <BoathouseMark />
        {home && unread.has(home.id) && !(view === 'chat' && selectedId === home.id) && <span className="unread-dot rail-unread" role="img" aria-label="Unread messages" />}
        {home?.status === 'waiting' && <span className="rail-dot" role="img" aria-label="Needs your OK" />}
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
        {NAV.map((n) => {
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
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          menu.confirm
            ? { label: 'Confirm new chat?', icon: 'check', onSelect: () => { api.freshSession(menu.agent.id).catch(() => {}) } }
            : { label: 'New chat', icon: 'newchat', keepOpen: true, onSelect: () => setMenu({ ...menu, confirm: true }) },
          { label: `Edit ${menu.agent.name}`, icon: 'edit', onSelect: () => setEditor({ mode: menu.agent.kind, agent: menu.agent }) },
          { label: 'Copy ID', icon: 'copy', onSelect: () => { void navigator.clipboard.writeText(menu.agent.id) } },
        ]} />
      )}
    </nav>
  )
}
