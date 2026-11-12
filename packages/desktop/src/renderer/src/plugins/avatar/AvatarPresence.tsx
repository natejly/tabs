import { useRef } from 'react'
import { useApp } from '../../context'
import { RAIL_AV } from '../../lib/railBots'
import { Avatar } from '../../ui'
import { Ava } from './Ava'
import { chatMood } from './mood'
import { useAvatarPref } from './prefs'

/** Bounce signal for a sidebar Bot: 0 until the first event, then alternates 1/2 so CSS restarts the animation. Fires when the chat gets selected, a message lands while you are elsewhere, or a run finishes while you are elsewhere. */
function useBounce(active: boolean, unseen: boolean, busy: boolean): number {
  const prev = useRef({ active, unseen, busy }), n = useRef(0)
  const p = prev.current
  if ((active && !p.active) || (unseen && !p.unseen) || (!busy && p.busy && !active)) n.current = n.current === 1 ? 2 : 1
  prev.current = { active, unseen, busy }
  return n.current
}

/** Sidebar avatar (slot rail-avatar): the 3D Bot wearing the chat's state. Motion lives in avatar.css (.ava-rail). Off: the flat avatar. */
export function RailAva({ agentId }: { agentId: string }) {
  const { agents, failedChats, unread, view, selectedId } = useApp()
  const agent = agents.find((a) => a.id === agentId)
  const on = useAvatarPref()
  const active = view === 'chat' && selectedId === agentId
  const busy = agent?.status === 'working' || agent?.status === 'thinking'
  const bounce = useBounce(active, !active && (unread.has(agentId) || !!agent?.markedUnread), busy)
  if (!agent) return null
  if (!on) return <Avatar agent={agent} size={RAIL_AV} />
  // A new chat gets a new session id, which drops the error. Thinking keeps its own mood (slow sway); chatMood folds it into working.
  const m = chatMood(agent.status, failedChats[agent.id]?.sessionId === agent.currentSessionId)
  return <span className="ava-rail" data-bounce={bounce || undefined}><Ava agent={agent} mood={m === 'working' && agent.status === 'thinking' ? 'thinking' : m} /></span>
}

/** The small Bot in the chat's status row (slot chat-status). Reacts to the pointer like any Ava; the status line beside it is what screen readers get. */
export function MiniAva({ agentId }: { agentId: string }) {
  const agent = useApp().agents.find((a) => a.id === agentId)
  return useAvatarPref() && agent ? <span className="ava-mini" aria-hidden="true"><Ava agent={agent} mood={agent.status === 'working' ? 'working' : 'thinking'} /></span> : null
}
