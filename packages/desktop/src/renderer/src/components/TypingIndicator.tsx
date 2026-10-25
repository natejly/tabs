import type { Agent } from '@boathouse/protocol'
import { Avatar } from '../ui'

/** iMessage-style three dots while a Bot is working and no reply text has arrived. `showAvatar` in crew chats. */
export function TypingIndicator({ agent, showAvatar }: { agent: Agent; showAvatar?: boolean }) {
  return (
    <div className="typing-row" data-bot={agent.id}>
      {showAvatar && <Avatar agent={agent} size="sm" />}
      <div className="typing-bubble" role="status" aria-label={`${agent.name} is typing`}><i /><i /><i /></div>
    </div>
  )
}
