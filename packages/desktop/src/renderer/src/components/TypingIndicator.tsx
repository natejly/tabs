import type { Agent } from '@boathouse/protocol'
import { Avatar } from '../ui'
import { presenceLine } from '../lib/visibility'

/** Three dots while a Bot is actively streaming output tokens. `showAvatar` in crew chats. */
export function TypingIndicator({ agent, showAvatar }: { agent: Agent; showAvatar?: boolean }) {
  const bubble = <div className="typing-bubble" role="status" aria-label={`${agent.name} is typing`}><i /><i /><i /></div>
  if (showAvatar) {
    return (
      <div className="sender-run" data-bot={agent.id}>
        <span className="sender-avatar"><Avatar agent={agent} size="sm" /></span>
        <div className="sender-body">{bubble}</div>
      </div>
    )
  }
  return <div className="typing-row" data-bot={agent.id}>{bubble}</div>
}

/** Shimmer status while a Bot is active but not yet outputting tokens (thinking, tool calls, waits). */
export function StatusIndicator({ agent, activity, showAvatar }: { agent: Agent; activity?: string; showAvatar?: boolean }) {
  const label = presenceLine(true, activity) ?? 'Thinking…'
  const content = <div className="activity-line shimmer" role="status" aria-label={`${agent.name}: ${label}`}>{label}</div>
  if (showAvatar) {
    return (
      <div className="sender-run" data-bot={agent.id}>
        <span className="sender-avatar"><Avatar agent={agent} size="sm" /></span>
        <div className="sender-body">{content}</div>
      </div>
    )
  }
  return <div className="typing-row" data-bot={agent.id}>{content}</div>
}
