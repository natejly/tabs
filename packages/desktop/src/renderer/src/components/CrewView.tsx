import { useState } from 'react'
import { useApp } from '../context'
import { openPanel } from '../lib/stage'
import { ContextMenu, CrewAvatar } from '../ui'
import { Chat } from './Chat'
import { CrewSettings } from './CrewSettings'

/** A crew room: the Bot chat with several Bots in it. The header is the Bot's, with the crew name, the member faces and the count; clicking it opens the crew settings (members, name, delete). */
export function CrewView() {
  const { selectedCrew: crew, agents } = useApp()
  const [settings, setSettings] = useState(false)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  if (!crew) return null
  const members = crew.memberIds.flatMap((id) => agents.find((a) => a.id === id) ?? [])
  const count = `${members.length} ${members.length === 1 ? 'Bot' : 'Bots'}`
  return (
    <>
      <Chat
        header={(toggle) => (
          <div className="chat-bar">
            <button type="button" className="chat-id" data-testid="chat-identity" aria-label={`${crew.name}, ${count}`} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, r.left), y: r.bottom + 4 }) }}>
              <CrewAvatar members={members} size={24} />
              <span className="chat-id-name truncate">{crew.name}</span>
              <span className="chat-id-sub">{count}</span>
            </button>
            <div className="chat-float">{toggle}</div>
          </div>
        )}
      />
      {at && <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={[
        { label: 'Members', icon: 'usersGroup', onSelect: () => openPanel(crew.id, 'Details') },
        { label: 'Crew settings', icon: 'settings', onSelect: () => setSettings(true) },
      ]} />}
      {settings && <CrewSettings id={crew.id} onClose={() => setSettings(false)} />}
    </>
  )
}
