import { useState } from 'react'
import { useApp } from '../context'
import { CrewAvatar } from '../ui'
import { Chat } from './Chat'
import { CrewSettings } from './CrewSettings'

/** A crew room: the Bot chat with several Bots in it. The header is the Bot's, with the crew name, the member faces and the count; clicking it opens the crew settings (members, name, delete). */
export function CrewView() {
  const { selectedCrew: crew, agents } = useApp()
  const [settings, setSettings] = useState(false)
  if (!crew) return null
  const members = crew.memberIds.flatMap((id) => agents.find((a) => a.id === id) ?? [])
  const count = `${members.length} ${members.length === 1 ? 'Bot' : 'Bots'}`
  return (
    <>
      <Chat
        header={(toggle) => (
          <div className="chat-bar">
            <button type="button" className="chat-id" data-testid="chat-identity" aria-label={`${crew.name}, ${count}. Crew settings`} onClick={() => setSettings(true)}>
              <CrewAvatar members={members} size={24} />
              <span className="chat-id-name truncate">{crew.name}</span>
              <span className="chat-id-sub">{count}</span>
            </button>
            <div className="chat-float">{toggle}</div>
          </div>
        )}
      />
      {settings && <CrewSettings id={crew.id} onClose={() => setSettings(false)} />}
    </>
  )
}
