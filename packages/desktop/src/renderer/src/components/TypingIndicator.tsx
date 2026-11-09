import type { Agent } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../api'
import { useAppOptional } from '../context'
import { reportChatError } from '../lib/bus'
import { Avatar } from '../ui'
import { Icon } from './icons'
import { presenceLine } from '../lib/visibility'
import { CLOCK_TICK_MS, statusClock, type ClockOut } from '../lib/statusClock'

/** Stops just the owner reply being answered (not helpers, not the queue). Keyed by message: a new turn's button is enabled again at once. */
export function StopReply({ agentId, messageId }: { agentId: string; messageId: string }) {
  const offline = useAppOptional()?.offline
  const [stopping, setStopping] = useState<string>()
  // Offline the request cannot reach the server, so the button says so instead of failing after a click.
  return <button type="button" className="btn sm ghost row-stop" disabled={stopping === messageId || offline} title={offline ? "Can't stop until the connection is back" : undefined} onClick={(e) => {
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

/** The clock for a status line: re-reads every few seconds in this component only (the chat does not re-render), so the text moves calmly. `turnStart` and `entryAt` come from the transcript; live events come from the app. */
export function useStatusClock(agentId: string, turnStart?: number, entryAt?: number): ClockOut {
  const app = useAppOptional()
  const offline = app?.offline, eventAt = app?.eventAt
  const read = (): ClockOut => { const live = eventAt?.(agentId); return statusClock({ now: Date.now(), turnStart, lastActivity: live === undefined ? entryAt : Math.max(live, entryAt ?? 0), shownAt: shownAt.current, offline }) }
  const shownAt = useRef(Date.now()) // first mount: the floor for "No update"
  const [out, setOut] = useState(read)
  useEffect(() => {
    const tick = () => setOut((cur) => { const n = read(); return n.suffix === cur.suffix && n.spoken === cur.spoken && n.replace === cur.replace ? cur : n })
    tick()
    const t = setInterval(tick, CLOCK_TICK_MS)
    return () => clearInterval(t)
  }, [agentId, turnStart, entryAt, offline]) // eslint-disable-line react-hooks/exhaustive-deps
  return out
}

/** Shimmer status while a Bot is active but not yet outputting tokens (thinking, tool calls, waits). */
export function StatusIndicator({ agent, activity, label: given, onClick, showAvatar, lead, stop, turnStart, entryAt }: { agent: Agent; activity?: string; /** Start of this turn and the newest transcript entry, for the elapsed time and "No update" notice (not for `label`/`onClick` child lines). */ turnStart?: number; entryAt?: number; /** Ready-made line (child work after the turn ended). */ label?: string; onClick?: () => void; showAvatar?: boolean; lead?: ReactNode; stop?: ReactNode }) {
  const clock = useStatusClock(agent.id, turnStart, entryAt)
  const own = !given && !onClick
  const label = (own && clock.replace) || given || presenceLine(true, activity) || 'Thinking'
  const suffix = own ? clock.suffix : ''
  const spoken = own && clock.spoken ? `${label}. ${clock.spoken}` : label
  // The role="status" element stays mounted (a remounted live region is not announced); the keyed inner span replays the one-shot flip on each new label.
  // The clock suffix is aria-hidden and the label holds the spoken text, so a tick announces nothing; only "No update" and "Waiting for connection" change what is read.
  const content = onClick
    ? <button type="button" className="activity-line shimmer status-link" aria-label={`${agent.name}: ${label}. Open tasks`} onClick={onClick}>{label}</button>
    : <div className="status-wrap" role="status" aria-label={`${agent.name}: ${spoken}`}><div key={label} className={`activity-line ${clock.replace && own ? 'status-offline' : 'shimmer'} status-flip`}>{label}{suffix && <span aria-hidden="true">{suffix}</span>}</div></div>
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
