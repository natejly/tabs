import type { Agent, AgentStatus, AvatarSpec } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAppOptional } from '../context'
import { botStyleOf } from '../lib/botColor'
import { presenceLine } from '../lib/visibility'
import { CLOCK_TICK_MS, statusClock, type ClockOut } from '../lib/statusClock'
import { useViewActive } from './KeepAlive'
import { BotCrewmate } from './crewmate/BotCrewmate'

/** Three dots while a Bot is actively streaming output tokens. `showAvatar` in crew chats. */
export function TypingIndicator({ agent, showAvatar, lead }: { agent: Agent; showAvatar?: boolean; /** Left of the text in a plain row (the chat-status slot), so it stays put between tool calls and streaming. Crew rows put it left of the name label. */ lead?: ReactNode }) {
  const bubble = <div className="typing-bubble" role="status" aria-label={`${agent.name} is typing`}><i /><i /><i /></div>
  if (showAvatar) {
    return (
      <div className="sender-run" data-bot={agent.id}>
        {lead}<div className="sender-body"><div className="sender-name bot-scope" style={botStyleOf(agent)}>{agent.name}</div>{bubble}</div>
      </div>
    )
  }
  return <div className="typing-row" data-bot={agent.id}>{lead}{bubble}</div>
}

/** The one waiting indicator at the foot of a turn that is still going (text streaming, tool calls, thinking, queued): [Bot] [dots] and, in a 1:1 chat, the status line after them (`children`). Mounted only while the turn runs: the owner's card or the end of the turn removes it. `bots` are the Bots answering (a crew names each one mid-turn), drawn as ~30px Crewmates in their thinking or working mood; the coding tab passes its provider logo as `lead` instead. The row has a fixed height and sits where the reply text will start, so when it goes nothing above or below it moves. */
export function StreamDots({ label = 'Working', bots, lead, children }: { label?: string; bots?: { id: string; name?: string; status?: AgentStatus; watching?: string; isMain?: boolean; avatar?: AvatarSpec }[]; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="stream-dots" role="status" aria-label={label} data-testid="stream-dots">
      {bots?.slice(0, 3).map((b) => <span key={b.id} className="stream-dots-avatar" data-testid="stream-dots-avatar" data-bot={b.id}><BotCrewmate agent={{ ...b, status: b.status === 'working' ? 'working' : 'thinking' }} size={30} dots={false} label="" /></span>)}
      {lead && <span className="stream-dots-avatar" data-testid="stream-dots-logo">{lead}</span>}
      <div className="typing-bubble"><i /><i /><i /></div>
      {children}
    </div>
  )
}

/** The clock for a status line: re-reads every few seconds in this component only (the chat does not re-render), so the text moves calmly. `turnStart` and `entryAt` come from the transcript; live events come from the app. */
export function useStatusClock(agentId: string, turnStart?: number, entryAt?: number): ClockOut {
  const app = useAppOptional()
  const offline = app?.offline, eventAt = app?.eventAt
  const read = (): ClockOut => { const live = eventAt?.(agentId); return statusClock({ now: Date.now(), turnStart, lastActivity: live === undefined ? entryAt : Math.max(live, entryAt ?? 0), shownAt: shownAt.current, offline }) }
  const shownAt = useRef(Date.now()) // first mount: the floor for "No update"
  const [out, setOut] = useState(read)
  const viewActive = useViewActive()
  useEffect(() => {
    if (!viewActive) return
    const tick = () => setOut((cur) => { const n = read(); return n.suffix === cur.suffix && n.spoken === cur.spoken && n.replace === cur.replace ? cur : n })
    tick()
    const t = setInterval(tick, CLOCK_TICK_MS)
    return () => clearInterval(t)
  }, [agentId, turnStart, entryAt, offline, viewActive]) // eslint-disable-line react-hooks/exhaustive-deps
  return out
}

/** Shimmer status while a Bot is active but not yet outputting tokens (thinking, tool calls, waits). */
export function StatusIndicator({ agent, activity, label: given, onClick, showAvatar, lead, turnStart, entryAt }: { agent: Agent; activity?: string; /** Start of this turn and the newest transcript entry, for the elapsed time and "No update" notice (not for `label`/`onClick` child lines). */ turnStart?: number; entryAt?: number; /** Ready-made line (child work after the turn ended). */ label?: string; onClick?: () => void; showAvatar?: boolean; lead?: ReactNode }) {
  const clock = useStatusClock(agent.id, turnStart, entryAt)
  const own = !given && !onClick
  const label = (own && clock.replace) || given || presenceLine(true, activity) || 'Thinking'
  const suffix = own ? clock.suffix : ''
  const spoken = own && clock.spoken ? `${label}. ${clock.spoken}` : label
  // The role="status" element stays mounted (a remounted live region is not announced); the keyed inner span replays the one-shot flip on each new label.
  // The clock suffix is aria-hidden and the label holds the spoken text, so a tick announces nothing; only "No update" and "Waiting for connection" change what is read.
  const content = onClick
    ? <button type="button" className="activity-line status-calm status-link" aria-label={`${agent.name}: ${label}. Open tasks`} onClick={onClick}>{label}</button>
    : <div className="status-wrap" role="status" aria-label={`${agent.name}: ${spoken}`}><div key={label} className={`activity-line ${clock.replace && own ? 'status-offline' : 'shimmer'} status-flip`}>{label}{suffix && <span aria-hidden="true">{suffix}</span>}</div></div>
  if (showAvatar) {
    return (
      <div className="sender-run" data-bot={agent.id}>
        {lead}<div className="sender-body"><div className="sender-name bot-scope" style={botStyleOf(agent)}>{agent.name}</div>{content}</div>
      </div>
    )
  }
  return <div className="typing-row" data-bot={agent.id}>{lead}{content}</div>
}
