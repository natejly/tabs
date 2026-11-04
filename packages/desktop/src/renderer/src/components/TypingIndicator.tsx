import type { Agent } from '@boathouse/protocol'
import type { ReactNode } from 'react'
import { Avatar } from '../ui'
import { presenceLine } from '../lib/visibility'

/** Three dots while a Bot is actively streaming output tokens. `showAvatar` in crew chats. */
export function TypingIndicator({ agent, showAvatar, lead }: { agent: Agent; showAvatar?: boolean; /** Left of the text in a plain row (the chat-status slot), so it stays put between tool calls and streaming. Crew rows keep their sender avatar. */ lead?: ReactNode }) {
  const bubble = <div className="typing-bubble" role="status" aria-label={`${agent.name} is typing`}><i /><i /><i /></div>
  if (showAvatar) {
    return (
      <div className="sender-run" data-bot={agent.id}>
        <span className="sender-avatar"><Avatar agent={agent} size="sm" /></span>
        <div className="sender-body">{bubble}</div>
      </div>
    )
  }
  return <div className="typing-row" data-bot={agent.id}>{lead}{bubble}</div>
}

/** Shimmer status while a Bot is active but not yet outputting tokens (thinking, tool calls, waits). */
export function StatusIndicator({ agent, activity, label: given, onClick, showAvatar, lead }: { agent: Agent; activity?: string; /** Ready-made line (child work after the turn ended). */ label?: string; onClick?: () => void; showAvatar?: boolean; lead?: ReactNode }) {
  const label = given ?? presenceLine(true, activity) ?? 'Thinking'
  // The role="status" element stays mounted (a remounted live region is not announced); the keyed inner span replays the one-shot flip on each new label.
  const content = onClick
    ? <button type="button" className="activity-line shimmer status-link" aria-label={`${agent.name}: ${label}. Open tasks`} onClick={onClick}>{label}</button>
    : <div className="status-wrap" role="status" aria-label={`${agent.name}: ${label}`}><div key={label} className="activity-line shimmer status-flip">{label}</div></div>
  if (showAvatar) {
    return (
      <div className="sender-run" data-bot={agent.id}>
        <span className="sender-avatar"><Avatar agent={agent} size="sm" /></span>
        <div className="sender-body">{content}</div>
      </div>
    )
  }
  return <div className="typing-row" data-bot={agent.id}>{lead}{content}</div>
}
