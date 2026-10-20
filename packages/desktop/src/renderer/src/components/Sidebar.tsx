import { useApp, type View } from '../context'

const NAV: { view: View; label: string }[] = [
  { view: 'tasks', label: 'Tasks' },
  { view: 'routines', label: 'Routines' },
  { view: 'library', label: 'Library' },
  { view: 'settings', label: 'Settings' },
]

export function Sidebar() {
  const { agents, selectedId, select, view, setView, setEditor } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const rooms = agents.filter((a) => a.kind === 'room')

  const item = (a: (typeof agents)[number]) => (
    <li key={a.id}>
      <button
        className={`side-item ${view === 'chat' && selectedId === a.id ? 'active' : ''}`}
        aria-current={view === 'chat' && selectedId === a.id ? 'page' : undefined}
        onClick={() => select(a.id)}
      >
        <span className="avatar small" style={{ background: a.color }} aria-hidden>{a.emoji}</span>
        <span className="side-name">{a.name}</span>
        <span className={`dot ${a.status}`} role="img" aria-label={a.status} title={a.status} />
      </button>
    </li>
  )

  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">Boathouse</div>
      <button className="btn primary block" onClick={() => setEditor({ mode: 'bot' })}>New Bot</button>
      <div className="side-section">Bots</div>
      <ul className="side-list">{bots.map(item)}</ul>
      <div className="side-section">
        Group chats
        <button className="btn small" onClick={() => setEditor({ mode: 'room' })} aria-label="New group chat">+</button>
      </div>
      <ul className="side-list">{rooms.map(item)}</ul>
      <span className="spacer" />
      <ul className="side-list">
        {NAV.map((n) => (
          <li key={n.view}>
            <button
              className={`side-item ${view === n.view ? 'active' : ''}`}
              aria-current={view === n.view ? 'page' : undefined}
              onClick={() => setView(n.view)}
            >
              {n.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
