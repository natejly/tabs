import type { Agent } from '@boathouse/protocol'
import { useState, type ReactNode } from 'react'
import { api } from '../api'
import { reportChatError } from '../lib/bus'
import { Avatar } from '../ui'
import { Icon } from './icons'
import { presenceLine } from '../lib/visibility'

/** Stops just the owner reply being answered (not helpers, not the queue). Keyed by message: a new turn's button is enabled again at once. */
export function StopReply({ agentId, messageId }: { agentId: string; messageId: string }) {
  const [stopping, setStopping] = useState<string>()
  return <button type="button" className="btn sm ghost row-stop" disabled={stopping === messageId} onClick={(e) => {
    if (e.detail > 1) return // with two live turns the button rebinds to the older one after a stop: a double click must not stop both
    setStopping(messageId)
    api.interrupt(agentId, messageId).catch((err) => { setStopping(undefined); reportChatError(agentId, err) })
  }}><Icon name="stop" size={12} /> Stop this reply</button>
}

/** Three dots while a Bot is actively streaming output tokens. `showAvatar` in crew chats. */
export function TypingIndicator({ agent, showAvatar, lead, stop }: { agent: Agent; showAvatar?: boolean; /** Last in a plain row (not crew): Stop on the running reply. */ stop?: ReactNode; /** Left of the text in a plain row (the chat-status slot), so it stays put between tool calls and streaming. Crew rows keep their sender avatar. */ lead?: ReactNode }) {
  const bubble = <div className="typing-bubble" role="status" aria-label={`${agent.name} is typing`}><i /><i /><i /></div>
  if (showAvatar) {
    return (
      <div className="sender-run" data-bot={agent.id}>
        <span className="sender-avatar"><Avatar agent={agent} size="sm" /></span>
        <div className="sender-body">{bubble}</div>
      </div>
    )
  }
  return <div className="typing-row" data-bot={agent.id}>{lead}{bubble}{stop}</div>
}

/** Shimmer status while a Bot is active but not yet outputting tokens (thinking, tool calls, waits). */
export function StatusIndicator({ agent, activity, label: given, onClick, showAvatar, lead, stop }: { agent: Agent; activity?: string; /** Ready-made line (child work after the turn ended). */ label?: string; onClick?: () => void; showAvatar?: boolean; lead?: ReactNode; stop?: ReactNode }) {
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
  return <div className="typing-row" data-bot={agent.id}>{lead}{content}{stop}</div>
}
