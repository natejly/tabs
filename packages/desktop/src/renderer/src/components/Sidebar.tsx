import type { Agent } from '@grokbot/protocol'
import { useApp, type View } from '../context'
import { agentStatusLabel } from '../lib/groupEntries'
import { Avatar, Kbd } from '../ui'
import { Icon, type IconName } from './icons'

const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: 'tasks', label: 'Tasks', icon: 'tasks' },
  { view: 'routines', label: 'Routines', icon: 'routines' },
]
const FOOT: { view: View; label: string; icon: IconName }[] = [
  { view: 'library', label: 'Library', icon: 'library' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
]
const SETTINGS_VIEWS: View[] = ['settings', 'activity', 'usage']

export function Sidebar() {
  const {
    agents, tasks, selectedId, select, view, setView, setEditor, setSwitcherOpen, unread,
    waitingCount, halted, showAvatars,
  } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const rooms = agents.filter((a) => a.kind === 'room')
  const runningTasks = tasks.filter((t) => t.status === 'running').length
  const badge: Partial<Record<View, number>> = { tasks: runningTasks, settings: waitingCount }

  const nav = (items: typeof NAV) => (
    <ul className="side-list side-nav">
      {items.map((n) => {
        const count = badge[n.view] ?? 0
        const on = n.view === 'settings' ? SETTINGS_VIEWS.includes(view) : view === n.view
        return (
          <li key={n.view}>
            <button
              className={`side-item${on ? ' active' : ''}`}
              aria-current={on ? 'page' : undefined}
              onClick={() => setView(n.view)}
            >
              <Icon name={n.icon} />
              <span className="side-name">{n.label}</span>
              {count > 0 && <span className={`badge ${n.view === 'settings' ? 'warn' : 'info'}`} aria-label={`${count} ${n.view === 'settings' ? 'waiting' : 'running'}`}>{count}</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )

  const item = (a: Agent) => {
    const active = view === 'chat' && selectedId === a.id
    const isUnread = unread.has(a.id) && !active
    return (
      <li key={a.id}>
        <button
          className={`side-item${active ? ' active' : ''}`}
          aria-current={active ? 'page' : undefined}
          onClick={() => select(a.id)}
        >
          {showAvatars ? <Avatar agent={a} size="sm" /> : <span className={`dot ${a.status}`} role="img" aria-label={agentStatusLabel(a.status)} />}
          <span className="side-name truncate">{a.name}</span>
          {isUnread && <span className="unread-dot" role="img" aria-label="Unread messages" />}
        </button>
      </li>
    )
  }

  return (
    <nav className="sidebar" aria-label="Main">
      <div className="side-top">
        <div className="brand">Boathouse</div>
      </div>
      <button className="side-search" onClick={() => setSwitcherOpen(true)} aria-label="Search Bots and pages (Command K)">
        <Icon name="search" size={14} />
        <span className="grow">Search…</span>
        <Kbd>⌘K</Kbd>
      </button>

      <div className="side-scroll">
        <div className="side-section">Bots</div>
        {bots.length === 0
          ? <p className="side-empty">No Bots</p>
          : <ul className="side-list">{bots.map(item)}</ul>}
        <div className="side-section">Group chats</div>
        {rooms.length > 0 && <ul className="side-list">{rooms.map(item)}</ul>}
      </div>

      {halted && (
        <div className="side-stop">
          <div className="side-halted" role="status"><span className="dot bad" /> Stopped</div>
        </div>
      )}

      {nav(NAV)}
      <div className="side-create">
        <button className="btn sm" onClick={() => setEditor({ mode: 'bot' })}>
          <Icon name="plus" size={13} /> New Bot
        </button>
        <button className="btn sm" onClick={() => setEditor({ mode: 'room' })}>
          <Icon name="plus" size={13} /> New Group
        </button>
      </div>
      {nav(FOOT)}
    </nav>
  )
}
