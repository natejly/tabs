import { useApp } from '../context'
import { BotPillMenu } from './BotPillMenu'
import { Chat } from './Chat'

/** A crew room: the Bot chat with several Bots in it. The header is the Bot's, with the crew name, the member faces and the count; the name opens a menu (members, crew settings). */
export function CrewView({ bare = false }: { /** The top rail carries the name and the panel controls: no header here. */ bare?: boolean }) {
  const { selectedCrew: crew, agents } = useApp()
  if (!crew) return null
  const members = crew.memberIds.flatMap((id) => agents.find((a) => a.id === id) ?? [])
  return (
    <Chat
      bare={bare}
      header={(toggle) => (
        <div className="chat-bar">
          <BotPillMenu crew={crew} members={members} />
          <div className="chat-float">{toggle}</div>
        </div>
      )}
    />
  )
}
