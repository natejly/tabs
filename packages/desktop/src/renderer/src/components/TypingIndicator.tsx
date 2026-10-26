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
export function StatusIndicator({ agent, activity, label: given, onClick, showAvatar }: { agent: Agent; activity?: string; /** Ready-made line (child work after the turn ended). */ label?: string; onClick?: () => void; showAvatar?: boolean }) {
  const label = given ?? presenceLine(true, activity) ?? 'Thinking'
  const content = onClick
    ? <button type="button" className="activity-line shimmer status-link" aria-label={`${agent.name}: ${label}. Open tasks`} onClick={onClick}>{label}</button>
    : <div className="activity-line shimmer" role="status" aria-label={`${agent.name}: ${label}`}>{label}</div>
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
