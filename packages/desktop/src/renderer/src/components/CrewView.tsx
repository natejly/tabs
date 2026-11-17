import { useApp } from '../context'
import { BotPillMenu } from './BotPillMenu'
import { Chat } from './Chat'

/** A crew room: the Bot chat with several Bots in it. The header is the Bot's, with the crew name, the member faces and the count; the name opens a menu (members, crew settings). */
export function CrewView() {
  const { selectedCrew: crew, agents } = useApp()
  if (!crew) return null
  const members = crew.memberIds.flatMap((id) => agents.find((a) => a.id === id) ?? [])
  return (
    <Chat
      header={(toggle) => (
        <div className="chat-bar">
          <BotPillMenu crew={crew} members={members} />
          <div className="chat-float">{toggle}</div>
        </div>
      )}
    />
  )
}
