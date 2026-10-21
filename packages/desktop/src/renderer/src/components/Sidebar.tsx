import type { Agent } from '@grokbot/protocol'
import { useState } from 'react'
import { errText } from '../api'
import { useApp, type View } from '../context'
import { agentStatusLabel } from '../lib/groupEntries'
import { Avatar, Kbd } from '../ui'
import { Icon, type IconName } from './icons'

const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: 'tasks', label: 'Tasks', icon: 'tasks' },
  { view: 'routines', label: 'Routines', icon: 'routines' },
  { view: 'library', label: 'Library', icon: 'library' },
  { view: 'activity', label: 'Activity', icon: 'activity' },
  { view: 'usage', label: 'Usage', icon: 'usage' },
  { view: 'settings', label: 'Settings', icon: 'settings' },
]

export function Sidebar() {
  const {
    agents, tasks, selectedId, select, view, setView, setEditor, setSwitcherOpen, unread,
    anyRunning, waitingCount, halted, stopAll, showAvatars,
  } = useApp()
  const [stopping, setStopping] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const bots = agents.filter((a) => a.kind === 'bot')
  const rooms = agents.filter((a) => a.kind === 'room')
  const runningTasks = tasks.filter((t) => t.status === 'running').length
  const badge: Partial<Record<View, number>> = { tasks: runningTasks, activity: waitingCount }

  const doStop = async () => {
    setStopping(true)
    setErr(null)
    try { await stopAll() } catch (e) { setErr(errText(e)) } finally { setStopping(false) }
  }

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
          {showAvatars ? <Avatar agent={a} size="sm" still={!active && a.status !== 'waiting'} /> : <span className={`dot ${a.status}`} role="img" aria-label={agentStatusLabel(a.status)} />}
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
        <button className="btn sm primary" onClick={() => setEditor({ mode: 'bot' })}>
          <Icon name="plus" size={13} /> New Bot
        </button>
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
        <div className="side-section">
          <span>Group chats</span>
          <button className="btn ghost icon sm" onClick={() => setEditor({ mode: 'room' })} aria-label="New group chat" title="New group chat">
            <Icon name="plus" size={13} />
          </button>
        </div>
        {rooms.length > 0 && <ul className="side-list">{rooms.map(item)}</ul>}
      </div>

      {(halted || anyRunning || waitingCount > 0) && (
        <div className="side-stop">
          {halted ? (
            <div className="side-halted" role="status"><span className="dot bad" /> Stopped</div>
          ) : (
            <button className="btn danger sm block" onClick={doStop} aria-busy={stopping} disabled={stopping}>
              <Icon name="stopall" size={14} /> Stop all
            </button>
          )}
          {err && <div className="error-text" role="alert">{err}</div>}
        </div>
      )}

      <ul className="side-list side-nav">
        {NAV.map((n) => {
          const count = badge[n.view] ?? 0
          return (
            <li key={n.view}>
              <button
                className={`side-item${view === n.view ? ' active' : ''}`}
                aria-current={view === n.view ? 'page' : undefined}
                onClick={() => setView(n.view)}
              >
                <Icon name={n.icon} />
                <span className="side-name">{n.label}</span>
                {count > 0 && <span className={`badge ${n.view === 'activity' ? 'warn' : 'info'}`} aria-label={`${count} ${n.view === 'activity' ? 'waiting' : 'running'}`}>{count}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
